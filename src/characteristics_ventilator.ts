import { CharacteristicValue } from 'homebridge';
import { MultiWrapper, ThermostatCharacteristicWrapper } from './characteristics_base';
import { STATUS } from './api/constants';
import { convertCharLevel2SystemVentSpeed, convertSystemVentSpeed2CharLevel, detectVentilatorSpeeds } from './helpers';

/*
 * Controls for the ventilator (air exchanger), shown as a fan whose speed
 * slider snaps to the system's own MANUAL fresh-air speeds. Newer systems
 * have six (Low 25%, Low 50%, Low 75%, Low 100%, Medium, High; the
 * percentages are minutes of each hour at low speed), older ones three (Low,
 * Medium, High). The set is detected from the saved settings, or forced with
 * the ventilatorSpeeds option.
 *
 * The Home app shows a fan slider as a percent, and six speeds don't divide
 * 0-100% into round numbers, so the slider leaves out Low 75% and moves in
 * 20% steps: 20 Low 25%, 40 Low 50%, 60 Low 100%, 80 Medium, 100 High. Low 75%
 * (set by Auto or the Bryant app) shows as 60%. Three speeds are 33/67/100%.
 * A profile in AUTO mode shows its maximum speed and switches to MANUAL when
 * a speed is chosen here.
 *
 * Reads and writes the comfort profile of the zone's current activity (Home
 * for home/wake/sleep/manual, Away, or Vacation), for both heating and
 * cooling. A change made here is a manual choice, so it is announced on
 * VENTILATOR_MANUAL_EVENT, which turns automatic CO2 control off.
 */
export const VENTILATOR_MANUAL_EVENT = 'ventilator_manual_change';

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

// The speeds the slider offers, one per step
export function sliderSpeeds(speeds: string[]): string[] {
  return speeds.length === 6 ? speeds.filter(speed => speed !== 'low75') : speeds;
}

// Slider step: 20% for the five six-speed positions; three speeds snap in code
export function sliderStep(speeds: string[]): number {
  return sliderSpeeds(speeds).length === 5 ? 20 : 1;
}

// Where the running speed sits on the slider (0 = off)
export function ventSpeed2Percent(speed: string, speeds: string[]): number {
  const steps = sliderSpeeds(speeds);
  const own = convertCharLevel2SystemVentSpeed(convertSystemVentSpeed2CharLevel(speed, speeds), speeds);
  const shown = steps.includes(own) ? own : 'low100';
  return Math.round((steps.indexOf(shown) + 1) * 100 / steps.length);
}

// The speed for a slider position; any position above 0 is at least the lowest
export function ventPercent2Speed(percent: number, speeds: string[]): string | null {
  const steps = sliderSpeeds(speeds);
  if (percent <= 0) {
    return null;
  }
  const i = Math.min(steps.length, Math.max(1, Math.round(percent * steps.length / 100)));
  return steps[i - 1];
}

class VentilatorSpeed extends ThermostatCharacteristicWrapper {
  ctype = this.Characteristic.RotationSpeed;
  props = { minValue: 0, maxValue: 100, minStep: 20 };

  get = async () => {
    const [mode, speed] = await this.system.config.getActivityVentilator(await this.getActivity());
    const speeds = await ventilatorSpeeds(this.system, this.context.ventilatorSpeeds);
    return mode === STATUS.OFF ? 0 : ventSpeed2Percent(speed, speeds);
  };

  set = async (value: CharacteristicValue) => {
    this.system.events.emit(VENTILATOR_MANUAL_EVENT);
    const speeds = await ventilatorSpeeds(this.system, this.context.ventilatorSpeeds);
    const speed = ventPercent2Speed(Number(value), speeds);
    await this.system.config.setActivityVentilator(
      await this.getActivity(),
      speed !== null,
      speed,
      speeds,
    );
  };
}

export class VentilatorService extends MultiWrapper {
  WRAPPERS = [VentilatorActive, VentilatorSpeed];
}
