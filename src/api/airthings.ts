/**
 * Airthings consumer API client: current CO2 from every sensor on an account.
 *
 * Uses the client-credentials login (scope read:device:current_values).
 * Readings older than maxAgeMinutes are dropped, so a sensor with a dead
 * battery or out of hub range can't hold the ventilator speed up or down.
 */
import Axios, { AxiosInstance } from 'axios';

export const AIRTHINGS_TOKEN_URL = 'https://accounts-api.airthings.com/v1/token';
export const AIRTHINGS_API_URL = 'https://ext-api.airthings.com/v1';
const DEVICE_LIST_TTL_MS = 60 * 60 * 1000;

export interface Co2Reading {
  name: string;
  co2: number;
  ageMinutes: number;
}

interface AirthingsDevice {
  id: string;
  name: string;
}

export class AirthingsClient {
  private token = '';
  private tokenExpires = 0;
  private devices: AirthingsDevice[] | null = null;
  private devicesFetched = 0;
  private readonly http: AxiosInstance;

  constructor(
    private readonly clientId: string,
    private readonly clientSecret: string,
    private readonly maxAgeMinutes = 30,
    http?: AxiosInstance,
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

  async co2Devices(): Promise<AirthingsDevice[]> {
    if (!this.devices || Date.now() - this.devicesFetched > DEVICE_LIST_TTL_MS) {
      const data = await this.get<{ devices?: { id: string | number; sensors?: string[]; segment?: { name?: string } }[] }>('/devices');
      this.devices = (data.devices || [])
        .filter(d => (d.sensors || []).some(s => String(s).toLowerCase() === 'co2'))
        .map(d => ({ id: String(d.id), name: d.segment?.name || String(d.id) }));
      this.devicesFetched = Date.now();
    }
    return this.devices;
  }

  /** Fresh CO2 readings; sensors that fail or report stale data are skipped. */
  async readings(): Promise<Co2Reading[]> {
    const devices = await this.co2Devices();
    const results = await Promise.all(devices.map(async device => {
      try {
        const data = (await this.get<{ data?: { co2?: number; time?: number } }>(`/devices/${device.id}/latest-samples`)).data || {};
        const ageMs = Date.now() - (data.time || 0) * 1000;
        if (typeof data.co2 !== 'number' || ageMs > this.maxAgeMinutes * 60 * 1000) {
          return null;
        }
        return { name: device.name, co2: data.co2, ageMinutes: Math.round(ageMs / 60000) };
      } catch {
        return null;
      }
    }));
    return results.filter((r): r is Co2Reading => r !== null);
  }
}
