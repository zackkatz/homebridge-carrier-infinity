import fs from 'fs';
import path from 'path';
import { Logger } from 'homebridge';
import { CarrierInfinityHomebridgePlatform } from './platform';
import { SystemModelGraphQL } from './api/models_graphql';
import { PrefixLogger } from './helper_logging';
import { ACTIVITY, VENTILATOR_MODE } from './api/constants';
import { AirthingsClient } from './api/airthings';
import {
  DEFAULT_AUTO_STEPS,
  DEFAULT_AUTO_STEPS_THREE,
  VentilatorAutoController,
  VentilatorAutoStepConfig,
  autoStepsFromConfig,
} from './ventilator_auto';
import { VENTILATOR_MANUAL_EVENT, ventilatorSpeeds } from './characteristics_ventilator';
import { convertCharLevel2SystemVentSpeed, convertSystemVentSpeed2CharLevel } from './helpers';
import { HomeTelemetry } from './home_telemetry';

export interface VentilatorAutoConfig {
  airthingsClientId: string;
  airthingsClientSecret: string;
  steps?: VentilatorAutoStepConfig[];
  deadband?: number;
  confirmations?: number;
  maxAgeMinutes?: number;
  intervalMinutes?: number;
}

// After Auto changes the speed, wait this long before treating a different
// reading as a change made in the Carrier/Bryant app (Bryant applies changes
// within 1-2 minutes).
const OUTSIDE_CHANGE_GRACE_MS = 4 * 60 * 1000;

/**
 * The Smart switch, when on, sets
 * the ventilator speed from the highest Airthings CO2 reading every few
 * minutes. Any manual ventilator change (HomeKit, or the Carrier/Bryant app)
 * turns it off. The on/off state is kept in a small file in the Homebridge
 * storage folder.
 */
export class VentilatorAuto {
  private controller: VentilatorAutoController | null = null;
  private speeds: string[] = [];
  private readonly system: SystemModelGraphQL;
  private readonly log: Logger;
  private readonly airthings: AirthingsClient;
  private readonly stateFile: string;
  private readonly telemetry?: HomeTelemetry;
  private readonly listeners: ((on: boolean) => void)[] = [];
  private on: boolean;
  private lastAutoLevel: number | null = null;
  private lastAutoAt = 0;
  private running = false;
  private revision = 0;

  constructor(
    platform: CarrierInfinityHomebridgePlatform,
    private readonly context: Record<string, string>,
    private readonly options: VentilatorAutoConfig,
    airthings?: AirthingsClient,
  ) {
    this.system = platform.systems[context.serialNumber];
    this.log = new PrefixLogger(this.system.log, context.name);
    this.telemetry = platform.telemetry;
    const telemetry = this.telemetry;
    this.airthings = airthings ||
      new AirthingsClient(options.airthingsClientId, options.airthingsClientSecret, options.maxAgeMinutes ?? 30, undefined,
        telemetry ? (name, { serialNumber, recorded, sensors }) => {
          telemetry.record('airthings', 'samples', String(serialNumber), { name, recorded, sensors });
        } : undefined);
    this.stateFile = path.join(platform.api.user.storagePath(), `carrier-infinity-ventilator-auto-${context.serialNumber}.json`);
    this.on = this.loadState();
    this.telemetry?.record('bryant', 'smart_state', context.serialNumber, { enabled: this.on, reason: 'startup' });

    this.system.events.on(VENTILATOR_MANUAL_EVENT, () => this.setOn(false, 'ventilator changed by hand'));
    const intervalMs = Math.max(1, options.intervalMinutes ?? 5) * 60 * 1000;
    setInterval(() => this.tick(), intervalMs).unref?.();
    setTimeout(() => this.tick(), 15 * 1000).unref?.();
  }

  private loadState(): boolean {
    try {
      return JSON.parse(fs.readFileSync(this.stateFile, 'utf8')).on !== false;
    } catch {
      return true; // on by default
    }
  }

  private saveState(): void {
    try {
      fs.writeFileSync(this.stateFile, JSON.stringify({ on: this.on }));
    } catch (e) {
      this.log.warn('Could not save Smart state:', String(e));
    }
  }

  isOn(): boolean {
    return this.on;
  }

  /** Called with the new state whenever Auto turns on or off. */
  onChange(listener: (on: boolean) => void): void {
    this.listeners.push(listener);
  }

  setOn(on: boolean, why: string): void {
    if (this.on === on) {
      return;
    }
    this.on = on;
    this.revision++;
    this.saveState();
    this.controller?.reset();
    this.lastAutoLevel = null;
    this.listeners.forEach(listener => listener(on));
    this.log.info(`Smart ${on ? 'on' : 'off'} (${why}).`);
    this.telemetry?.record('bryant', 'smart_state', this.context.serialNumber, { enabled: on, reason: why });
    if (on) {
      this.tick();
    }
  }

  private speedName(level: number): string {
    return level > 0 ? convertCharLevel2SystemVentSpeed(level, this.speeds) : 'off';
  }

  /** (Re)builds the controller when the system's speed set is known or changes. */
  private async ensureController(): Promise<VentilatorAutoController> {
    const speeds = await ventilatorSpeeds(this.system, this.context.ventilatorSpeeds);
    if (!this.controller || speeds.join() !== this.speeds.join()) {
      this.speeds = speeds;
      const configured = autoStepsFromConfig(this.options.steps, speeds);
      const steps = configured.length ? configured
        : speeds.length === 3 ? DEFAULT_AUTO_STEPS_THREE : DEFAULT_AUTO_STEPS;
      this.controller = new VentilatorAutoController(steps, this.options.deadband ?? 50, this.options.confirmations ?? 2);
    }
    return this.controller;
  }

  private async activity(): Promise<string> {
    if (await this.system.status.getZoneActivity(this.context.zone) === ACTIVITY.VACATION) {
      return ACTIVITY.VACATION;
    }
    return await this.system.config.getZoneActivity(this.context.zone);
  }

  /** One check: read CO2, pick a level, change the ventilator if needed. */
  async tick(): Promise<void> {
    if ((!this.on && !this.telemetry) || this.running) {
      return;
    }
    this.running = true;
    const revision = this.revision;
    try {
      if (!this.on) {
        await this.airthings.readings();
        return;
      }
      const controller = await this.ensureController();
      const activity = await this.activity();
      const [mode, speed] = await this.system.config.getActivityVentilator(activity, this.context.zone);
      if (this.revision !== revision) {
        return;
      }
      const nativeAuto = mode === VENTILATOR_MODE.AUTO;
      const current = mode === VENTILATOR_MODE.OFF ? 0 : convertSystemVentSpeed2CharLevel(speed, this.speeds);

      const settled = Date.now() - this.lastAutoAt > OUTSIDE_CHANGE_GRACE_MS;
      if (this.lastAutoLevel !== null && settled && (nativeAuto || current !== this.lastAutoLevel)) {
        this.setOn(false, 'ventilator changed outside HomeKit');
        return;
      }

      const readings = await this.airthings.readings();
      if (this.revision !== revision) {
        return;
      }
      if (!readings.length) {
        this.telemetry?.record('bryant', 'smart_no_co2', this.context.serialNumber, {});
        this.log.warn('No fresh CO2 readings from Airthings; leaving the speed as it is.');
        return;
      }
      const top = readings.reduce((a, b) => (b.co2 > a.co2 ? b : a));
      const target = controller.decide(top.co2, nativeAuto ? 0 : current);
      this.telemetry?.record('bryant', 'smart_decision', this.context.serialNumber, {
        activity, configuredMode: mode, configuredSpeed: this.speedName(current), targetSpeed: this.speedName(target),
        room: top.name, co2: top.co2, ageMinutes: top.ageMinutes, requested: target !== current || nativeAuto,
      });
      if (target === current && !nativeAuto) {
        this.lastAutoLevel = current;
        this.log.debug(`CO2 ${top.co2} ppm (${top.name}), staying at ${this.speedName(current)}.`);
        return;
      }
      this.log.info(`CO2 ${top.co2} ppm in ${top.name}, setting the ventilator to ${this.speedName(target)}.`);
      this.lastAutoLevel = target;
      this.lastAutoAt = Date.now();
      await this.system.config.setActivityVentilator(
        activity,
        target > 0,
        target > 0 ? convertCharLevel2SystemVentSpeed(target, this.speeds) : null,
        this.speeds,
      );
    } catch (e) {
      this.telemetry?.record('bryant', 'smart_error', this.context.serialNumber, {
        error: e instanceof Error ? e.name : 'Unknown error',
      });
      this.log.warn('Smart check failed:', e instanceof Error ? e.message : String(e));
    } finally {
      this.running = false;
      if (this.on && this.revision !== revision) {
        void this.tick();
      }
    }
  }
}
