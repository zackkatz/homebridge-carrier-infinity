import { CharacteristicValue } from 'homebridge';
import { MultiWrapper, ThermostatCharacteristicWrapper } from './characteristics_base';
import { STATUS } from './api/constants';
import { convertCharPercent2SystemVentSpeed, convertSystemVentSpeed2CharPercent } from './helpers';

/*
 * Controls for the ventilator (air exchanger), shown as a fan:
 * off, or 25/50/75/100% = low50/low100/med/high.
 *
 * Reads and writes the comfort profile of the zone's current activity (Home
 * for home/wake/sleep/manual, Away, or Vacation), for both heating and
 * cooling. A change made here is a manual choice, so it is announced on
 * VENTILATOR_MANUAL_EVENT, which turns automatic CO2 control off.
 */
export const VENTILATOR_MANUAL_EVENT = 'ventilator_manual_change';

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
    );
  };
}

class VentilatorSpeed extends ThermostatCharacteristicWrapper {
  ctype = this.Characteristic.RotationSpeed;
  props = { minValue: 0, maxValue: 100, minStep: 25 };

  get = async () => {
    const [mode, speed] = await this.system.config.getActivityVentilator(await this.getActivity());
    return mode === STATUS.OFF ? 0 : convertSystemVentSpeed2CharPercent(speed);
  };

  set = async (value: CharacteristicValue) => {
    this.system.events.emit(VENTILATOR_MANUAL_EVENT);
    const percent = Number(value);
    await this.system.config.setActivityVentilator(
      await this.getActivity(),
      percent > 0,
      percent > 0 ? convertCharPercent2SystemVentSpeed(percent) : null,
    );
  };
}

export class VentilatorService extends MultiWrapper {
  WRAPPERS = [VentilatorActive, VentilatorSpeed];
}
