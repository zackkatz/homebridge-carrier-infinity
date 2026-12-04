import fs from 'fs';
import path from 'path';
import { CharacteristicValue, Service } from 'homebridge';
import { CarrierInfinityHomebridgePlatform } from './platform';
import { AccessoryInformation } from './characteristics_base';
import { BaseAccessory } from './accessory_base';
import { ACTIVITY, STATUS } from './api/constants';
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
 * "Ventilator Auto" switch: while on, sets the ventilator speed from the
 * highest Airthings CO2 reading every few minutes. Any manual ventilator
 * change (HomeKit, or the Carrier/Bryant app) turns it off. The on/off state
 * is kept in a small file in the Homebridge storage folder.
 */
export class VentilatorAutoAccessory extends BaseAccessory {
  private controller: VentilatorAutoController | null = null;
  private speeds: string[] = [];
  private readonly airthings: AirthingsClient;
  private readonly stateFile: string;
  private readonly switchService: Service;
  private on: boolean;
  private lastAutoLevel: number | null = null;
  private lastAutoAt = 0;
  private running = false;

  protected ID(context: Record<string, string>): string {
    return `VENTILATORAUTO:${context.serialNumber}`;
  }

  constructor(
    platform: CarrierInfinityHomebridgePlatform,
    context: Record<string, string>,
    private readonly options: VentilatorAutoConfig,
    airthings?: AirthingsClient,
  ) {
    super(platform, context);
    this.airthings = airthings ||
      new AirthingsClient(options.airthingsClientId, options.airthingsClientSecret, options.maxAgeMinutes ?? 30);
    this.stateFile = path.join(this.platform.api.user.storagePath(), `carrier-infinity-ventilator-auto-${context.serialNumber}.json`);
    this.on = this.loadState();

    this.switchService = this.accessory.getService(this.platform.Service.Switch) ||
      this.accessory.addService(this.platform.Service.Switch, context.name);
    this.switchService.setCharacteristic(this.platform.Characteristic.Name, context.name);
    this.switchService.getCharacteristic(this.platform.Characteristic.On)
      .onGet(() => this.on)
      .onSet((value: CharacteristicValue) => this.setOn(Boolean(value), 'turned on in HomeKit'));

    new AccessoryInformation(this.platform, this.accessory.context).wrap(
      this.accessory.getService(this.platform.Service.AccessoryInformation) ||
      this.accessory.addService(this.platform.Service.AccessoryInformation),
    );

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
      this.log.warn('Could not save Ventilator Auto state:', String(e));
    }
  }

  setOn(on: boolean, why: string): void {
    if (this.on === on) {
      return;
    }
    this.on = on;
    this.saveState();
    this.controller?.reset();
    this.lastAutoLevel = null;
    this.switchService.getCharacteristic(this.platform.Characteristic.On).updateValue(on);
    this.log.info(`Ventilator Auto ${on ? 'on' : 'off'} (${why}).`);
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
    if (!this.on || this.running) {
      return;
    }
    this.running = true;
    try {
      const controller = await this.ensureController();
      const activity = await this.activity();
      const [mode, speed] = await this.system.config.getActivityVentilator(activity);
      const current = mode === STATUS.OFF ? 0 : convertSystemVentSpeed2CharLevel(speed, this.speeds);

      const settled = Date.now() - this.lastAutoAt > OUTSIDE_CHANGE_GRACE_MS;
      if (this.lastAutoLevel !== null && settled && current !== this.lastAutoLevel) {
        this.setOn(false, 'ventilator changed outside HomeKit');
        return;
      }

      const readings = await this.airthings.readings();
      if (!readings.length) {
        this.log.warn('Ventilator Auto: no fresh CO2 readings from Airthings; leaving the speed as it is.');
        return;
      }
      const top = readings.reduce((a, b) => (b.co2 > a.co2 ? b : a));
      const target = controller.decide(top.co2, current);
      if (target === current) {
        this.lastAutoLevel = current;
        this.log.debug(`Ventilator Auto: CO2 ${top.co2} ppm (${top.name}), staying at ${this.speedName(current)}.`);
        return;
      }
      this.log.info(`Ventilator Auto: CO2 ${top.co2} ppm in ${top.name}, setting the ventilator to ${this.speedName(target)}.`);
      this.lastAutoLevel = target;
      this.lastAutoAt = Date.now();
      await this.system.config.setActivityVentilator(
        activity,
        target > 0,
        target > 0 ? convertCharLevel2SystemVentSpeed(target, this.speeds) : null,
        this.speeds,
      );
    } catch (e) {
      this.log.warn('Ventilator Auto check failed:', e instanceof Error ? e.message : String(e));
    } finally {
      this.running = false;
    }
  }
}
