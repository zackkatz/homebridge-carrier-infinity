import { CharacteristicValue } from 'homebridge';
import { MultiWrapper, ThermostatCharacteristicWrapper } from './characteristics_base';
import { STATUS } from './api/constants';
import { convertCharLevel2SystemVentSpeed, convertSystemVentSpeed2CharLevel, detectVentilatorSpeeds } from './helpers';

/*
 * Controls for the ventilator (air exchanger), shown as a fan whose 0-100%
 * slider is split evenly over the system's own MANUAL fresh-air speeds
 * (six speeds: 17, 33, 50, 67, 83, 100%; three: 33, 67, 100%). Newer systems
 * have six (1 Low 25%, 2 Low 50%, 3 Low 75%, 4 Low 100%, 5 Medium, 6 High;
 * the percentages are minutes of each hour at low speed), older ones three
 * (Low, Medium, High). The set is detected from the saved settings, or forced
 * with the ventilatorSpeeds option. 0 turns it off. A profile in AUTO mode
 * shows its maximum speed and switches to MANUAL when a speed is chosen here.
 *
 * Reads and writes the comfort profile of the zone's current activity (Home
 * for home/wake/sleep/manual, Away, or Vacation), for both heating and
 * cooling. A change made here is a manual choice, so it is announced on
 * VENTILATOR_MANUAL_EVENT, which turns automatic CO2 control off.
 */
export const VENTILATOR_MANUAL_EVENT = 'ventilator_manual_change';

// The Home app shows RotationSpeed as a percent, so speed N of n is N/n of 100%.
export function ventLevel2Percent(level: number, count: number): number {
  return Math.round(level * 100 / count);
}

// Any percent above 0 picks the nearest speed, and at least the lowest.
export function ventPercent2Level(percent: number, count: number): number {
  if (percent <= 0) {
    return 0;
  }
  return Math.min(count, Math.max(1, Math.round(percent * count / 100)));
}

export async function ventilatorSpeeds(
  system: { config: { getVentilatorSpeedValues(): Promise<string[]> } },
  override?: string,
): Promise<string[]> {
  return detectVentilatorSpeeds(await system.config.getVentilatorSpeedValues(), override);
}

class VentilatorActive extends ThermostatCharacteristicWrapper {
  ctype = this.Characteristic.Active;
  default_value = this.Characteristic.Active.INACTIVE;

  get = async () => {
    const [mode] = await this.system.config.getActivityVentilator(await this.getActivity());
    return mode === STATUS.OFF ? this.Characteristic.Active.INACTIVE : this.Characteristic.Active.ACTIVE;
  };

  set = async (value: CharacteristicValue) => {
    this.system.events.emit(VENTILATOR_MANUAL_EVENT);
    await this.system.config.setActivityVentilator(
      await this.getActivity(),
      value === this.Characteristic.Active.ACTIVE,
      null,
      await ventilatorSpeeds(this.system, this.context.ventilatorSpeeds),
    );
  };
}

class VentilatorSpeed extends ThermostatCharacteristicWrapper {
  ctype = this.Characteristic.RotationSpeed;
  props = { minValue: 0, maxValue: 100, minStep: 1 };

  get = async () => {
    const [mode, speed] = await this.system.config.getActivityVentilator(await this.getActivity());
    const speeds = await ventilatorSpeeds(this.system, this.context.ventilatorSpeeds);
    return mode === STATUS.OFF ? 0 : ventLevel2Percent(convertSystemVentSpeed2CharLevel(speed, speeds), speeds.length);
  };

  set = async (value: CharacteristicValue) => {
    this.system.events.emit(VENTILATOR_MANUAL_EVENT);
    const speeds = await ventilatorSpeeds(this.system, this.context.ventilatorSpeeds);
    const level = ventPercent2Level(Number(value), speeds.length);
    await this.system.config.setActivityVentilator(
      await this.getActivity(),
      level > 0,
      level > 0 ? convertCharLevel2SystemVentSpeed(level, speeds) : null,
      speeds,
    );
  };
}

export class VentilatorService extends MultiWrapper {
  WRAPPERS = [VentilatorActive, VentilatorSpeed];
}
