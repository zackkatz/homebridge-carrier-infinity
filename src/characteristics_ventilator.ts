import { CharacteristicValue, UnknownContext } from 'homebridge';
import { CarrierInfinityHomebridgePlatform } from './platform';
import { MultiWrapper, ThermostatCharacteristicWrapper } from './characteristics_base';
import { STATUS } from './api/constants';
import { convertCharLevel2SystemVentSpeed, convertSystemVentSpeed2CharLevel, detectVentilatorSpeeds } from './helpers';

/*
 * Controls for the ventilator (air exchanger): a fan for on/off, and one
 * switch per speed over the system's own MANUAL fresh-air speeds. Newer
 * systems have six (Low 25%, Low 50%, Low 75%, Low 100%, Medium, High; the
 * percentages are minutes of each hour at low speed), older ones three (Low,
 * Medium, High). The set is detected from the saved settings, or forced with
 * the ventilatorSpeeds option. Switches, not a slider: the Home app shows a
 * fan slider as a percent, and six speeds don't fit 0-100% in round numbers.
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

// Names for the Home app, which allows a name to end only in a letter or number
const SPEED_LABELS: Record<string, string> = {
  low25: 'Low 25', low50: 'Low 50', low75: 'Low 75', low100: 'Low 100', low: 'Low', med: 'Medium', high: 'High',
};

export function ventilatorSpeedLabel(speed: string): string {
  return SPEED_LABELS[speed] ?? speed;
}

// On while the ventilator runs at this speed. Turning one on picks its speed
// (the others turn off as the shared config updates); turning the current one
// off turns the ventilator off.
export class VentilatorSpeedSwitch extends ThermostatCharacteristicWrapper {
  ctype = this.Characteristic.On;

  constructor(
    platform: CarrierInfinityHomebridgePlatform,
    context: UnknownContext,
    protected readonly speed: string,
  ) {
    super(platform, context);
  }

  private async currentSpeed(speeds: string[]): Promise<string | null> {
    const [mode, speed] = await this.system.config.getActivityVentilator(await this.getActivity());
    return mode === STATUS.OFF ? null : convertCharLevel2SystemVentSpeed(convertSystemVentSpeed2CharLevel(speed, speeds), speeds);
  }

  get = async () => {
    const speeds = await ventilatorSpeeds(this.system, this.context.ventilatorSpeeds);
    return await this.currentSpeed(speeds) === this.speed;
  };

  set = async (value: CharacteristicValue) => {
    const speeds = await ventilatorSpeeds(this.system, this.context.ventilatorSpeeds);
    const running = await this.currentSpeed(speeds) === this.speed;
    if (!value && !running) {
      return; // already off
    }
    this.system.events.emit(VENTILATOR_MANUAL_EVENT);
    await this.system.config.setActivityVentilator(
      await this.getActivity(),
      Boolean(value),
      value ? this.speed : null,
      speeds,
    );
  };
}

export class VentilatorService extends MultiWrapper {
  WRAPPERS = [VentilatorActive];
}
