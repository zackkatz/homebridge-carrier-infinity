import { CharacteristicValue } from 'homebridge';
import { MultiWrapper, ThermostatCharacteristicWrapper } from './characteristics_base';
import { STATUS, VENTILATOR_MODE } from './api/constants';
import { convertCharLevel2SystemVentSpeed, convertSystemVentSpeed2CharLevel, detectVentilatorSpeeds } from './helpers';

/*
 * Controls for the ventilator (air exchanger), shown as a fan whose speed
 * slider snaps to the system's own MANUAL fresh-air speeds. Newer systems
 * have six (Low 25%, Low 50%, Low 75%, Low 100%, Medium, High; the
 * percentages are minutes of each hour at low speed), older ones three (Low,
 * Medium, High). The set is detected from the saved settings, or forced with
 * the ventilatorSpeeds option.
 *
 * The Home app shows a fan slider as a percent, so each speed sits on a 10%
 * grid in rough order of airflow: the four Low settings (part of each hour at
 * low speed) fill the bottom, Medium and High the top. The spacing is an
 * estimate, not a measured airflow. Six speeds: 10 Low 25%, 20 Low 50%,
 * 30 Low 75%, 40 Low 100%, 70 Medium, 100 High; three speeds: 40, 70, 100.
 * A position between speeds snaps to the nearest one. 0% is off, as the Home
 * app turns a fan off at the bottom of the slider.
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
    const [mode] = await this.system.config.getActivityVentilator(await this.getActivity(), this.context.zone);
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

// Slider position (percent) of each speed, by airflow
const SPEED_PERCENT: Record<string, number> = {
  low25: 10, low50: 20, low75: 30, low100: 40, low: 40, med: 70, high: 100,
};

// Where the running speed sits on the slider
export function ventSpeed2Percent(speed: string, speeds: string[]): number {
  const own = convertCharLevel2SystemVentSpeed(convertSystemVentSpeed2CharLevel(speed, speeds), speeds);
  return SPEED_PERCENT[own] ?? 100;
}

// The speed nearest a slider position (ties go to the faster speed);
// any position above 0 is at least the slowest
export function ventPercent2Speed(percent: number, speeds: string[]): string | null {
  if (percent <= 0) {
    return null;
  }
  let best = speeds[0];
  for (const speed of speeds) {
    const distance = Math.abs((SPEED_PERCENT[speed] ?? 100) - percent);
    if (distance <= Math.abs((SPEED_PERCENT[best] ?? 100) - percent)) {
      best = speed;
    }
  }
  return best;
}

class VentilatorSpeed extends ThermostatCharacteristicWrapper {
  ctype = this.Characteristic.RotationSpeed;
  props = { minValue: 0, maxValue: 100, minStep: 10 };

  get = async () => {
    const [mode, speed] = await this.system.config.getActivityVentilator(await this.getActivity(), this.context.zone);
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

class VentilatorTargetMode extends ThermostatCharacteristicWrapper {
  ctype = this.Characteristic.TargetFanState;

  get = async () => {
    const [mode] = await this.system.config.getActivityVentilator(await this.getActivity(), this.context.zone);
    return mode === VENTILATOR_MODE.AUTO ? this.ctype.AUTO : this.ctype.MANUAL;
  };

  set = async (value: CharacteristicValue) => {
    this.system.events.emit(VENTILATOR_MANUAL_EVENT);
    const activity = await this.getActivity();
    const automatic = value === this.ctype.AUTO;
    const [mode] = await this.system.config.getActivityVentilator(activity, this.context.zone);
    if (automatic || mode === VENTILATOR_MODE.AUTO) {
      const speeds = await ventilatorSpeeds(this.system, this.context.ventilatorSpeeds);
      await this.system.config.setActivityVentilatorMode(activity, automatic, speeds);
    }
  };
}

export class VentilatorService extends MultiWrapper {
  WRAPPERS = [VentilatorActive, VentilatorSpeed, VentilatorTargetMode];
}
