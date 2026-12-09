/**
 * Airthings consumer API client: current CO2 from every sensor on an account.
 *
 * Uses the client-credentials login (scope read:device:current_values).
 * Airthings allows 120 requests an hour per client, shared with anything
 * else using the same client (such as homebridge-airthings), so each check
 * is one request: the account's sensors endpoint returns every device. The
 * account id is looked up once and device names once an hour.
 * Readings older than maxAgeMinutes are dropped, so a sensor with a dead
 * battery or out of hub range can't hold the ventilator speed up or down.
 */
import Axios, { AxiosInstance } from 'axios';

export const AIRTHINGS_TOKEN_URL = 'https://accounts-api.airthings.com/v1/token';
export const AIRTHINGS_API_URL = 'https://consumer-api.airthings.com/v1';
const DEVICE_LIST_TTL_MS = 60 * 60 * 1000;

export interface Co2Reading {
  name: string;
  co2: number;
  ageMinutes: number;
}

interface SensorResult {
  serialNumber: string;
  sensors?: { sensorType: string; value: number }[];
  recorded?: string;
}

type ObserveSamples = (name: string, result: SensorResult) => void;

export class AirthingsClient {
  private token = '';
  private tokenExpires = 0;
  private accountId = '';
  private names: Record<string, string> | null = null;
  private namesFetched = 0;
  private readonly http: AxiosInstance;

  constructor(
    private readonly clientId: string,
    private readonly clientSecret: string,
    private readonly maxAgeMinutes = 30,
    http?: AxiosInstance,
    private readonly observeSamples?: ObserveSamples,
  ) {
    this.http = http || Axios.create({ timeout: 20000 });
  }

  private async authHeader(): Promise<Record<string, string>> {
    if (!this.token || Date.now() > this.tokenExpires - 60 * 1000) {
      const body = new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: this.clientId,
        client_secret: this.clientSecret,
        scope: 'read:device:current_values',
      }).toString();
      const response = await this.http.post(AIRTHINGS_TOKEN_URL, body, {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      });
      this.token = response.data.access_token;
      this.tokenExpires = Date.now() + (Number(response.data.expires_in) || 3600) * 1000;
    }
    return { Authorization: `Bearer ${this.token}` };
  }

  private async get<T>(path: string): Promise<T> {
    try {
      const response = await this.http.get<T>(AIRTHINGS_API_URL + path, { headers: await this.authHeader() });
      return response.data;
    } catch (e) {
      if (Axios.isAxiosError(e) && e.response?.status === 401) {
        this.token = '';
      }
      throw e;
    }
  }

  private async account(): Promise<string> {
    if (!this.accountId) {
      const data = await this.get<{ accounts?: { id: string }[] }>('/accounts');
      const id = data.accounts?.[0]?.id;
      if (!id) {
        throw new Error('Airthings returned no account');
      }
      this.accountId = id;
    }
    return this.accountId;
  }

  /** Device names by serial number, refreshed once an hour (they change only when renamed). */
  private async deviceNames(account: string): Promise<Record<string, string>> {
    if (!this.names || Date.now() - this.namesFetched > DEVICE_LIST_TTL_MS) {
      try {
        const data = await this.get<{ devices?: { serialNumber: string; name?: string }[] }>(`/accounts/${account}/devices`);
        this.names = Object.fromEntries((data.devices || []).map(d => [String(d.serialNumber), d.name || String(d.serialNumber)]));
        this.namesFetched = Date.now();
      } catch {
        // Names are only for the log; serial numbers will do
        this.names = this.names || {};
      }
    }
    return this.names;
  }

  /** Fresh CO2 readings from every CO2 sensor, in one request. */
  async readings(): Promise<Co2Reading[]> {
    const account = await this.account();
    const names = await this.deviceNames(account);
    const data = await this.get<{ results?: SensorResult[] }>(`/accounts/${account}/sensors?unit=metric`);
    const now = Date.now();
    const maxAgeMs = this.maxAgeMinutes * 60 * 1000;
    const readings: Co2Reading[] = [];
    for (const result of data.results || []) {
      const serial = String(result.serialNumber);
      const name = names[serial] || serial;
      this.observeSamples?.(name, result);
      const co2 = (result.sensors || []).find(s => s.sensorType === 'co2');
      const recorded = result.recorded;
      if (!co2 || typeof co2.value !== 'number' || typeof recorded !== 'string') {
        continue;
      }
      // Airthings sends UTC timestamps without a timezone suffix.
      const timestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(recorded) ? `${recorded}Z` : recorded;
      const ageMs = now - Date.parse(timestamp);
      if (!(ageMs >= 0 && ageMs <= maxAgeMs)) {
        continue;
      }
      readings.push({ name, co2: co2.value, ageMinutes: Math.round(ageMs / 60000) });
    }
    return readings;
  }
}
