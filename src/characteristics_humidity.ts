import { CharacteristicWrapper, MultiWrapper, ThermostatCharacteristicWrapper } from './characteristics_base';
import { STATUS } from './api/constants';

class CurrentRH extends CharacteristicWrapper {
  ctype = this.Characteristic.CurrentRelativeHumidity;
  get = async () => {
    return await this.system.status.getZoneHumidity(this.context.zone);
  };
}

class HumidifierActive extends ThermostatCharacteristicWrapper {
  ctype = this.Characteristic.Active;
  get = async () => {
    const activity_name = await this.getActivity();
    const [c_humidifier, c_dehumidifier] = await Promise.all([
      this.system.config.getActivityHumidifierState(activity_name),
      this.system.config.getActivityDehumidifierState(activity_name),
    ]);
    const humidifierOff = c_humidifier === STATUS.OFF;
    // The Home profile always dehumidifies, so "off" there means humidifier off.
    const turnedOff = this.system.config.getHumidifierChoice(activity_name).off === true &&
      this.system.config.isHomeHumidityProfile(activity_name);
    if (humidifierOff && (c_dehumidifier === STATUS.OFF || turnedOff)) {
      return this.Characteristic.Active.INACTIVE;
    }
    return this.Characteristic.Active.ACTIVE;
  };

  set = async (value) => {
    const activity_name = await this.getActivity();
    if (value === this.Characteristic.Active.INACTIVE) {
      this.system.config.setHumidifierChoice(activity_name, { off: true });
      await this.system.config.setHumidityConfig(activity_name, STATUS.OFF, STATUS.OFF);
      return;
    }
    // Turning back on returns to the last mode chosen; humidifier on otherwise.
    const choice = this.system.config.getHumidifierChoice(activity_name);
    this.system.config.setHumidifierChoice(activity_name, { off: false });
    if (choice.target === 'dehumidify') {
      await this.system.config.setHumidityConfig(activity_name, STATUS.OFF, STATUS.ON);
    } else if (choice.target === 'humidify') {
      await this.system.config.setHumidityConfig(activity_name, STATUS.ON, STATUS.OFF);
    } else {
      await this.system.config.setHumidityConfig(activity_name, STATUS.ON, STATUS.ON);
    }
  };
}

class HumidifierCurrentState extends ThermostatCharacteristicWrapper {
  ctype = this.Characteristic.CurrentHumidifierDehumidifierState;
  get = async () => {
    const activity_name = await this.getActivity();
    const [s_humidifier, s_dehumidifier, c_humidifier, c_dehumidifier] = await Promise.all([
      this.system.status.getHumidifier(),
      this.system.status.getDehumidifier(),
      this.system.config.getActivityHumidifierState(activity_name),
      this.system.config.getActivityDehumidifierState(activity_name),
    ]);
    if (s_humidifier === STATUS.ON) {
      return this.Characteristic.CurrentHumidifierDehumidifierState.HUMIDIFYING;
    } else if (s_dehumidifier === STATUS.ON) {
      return this.Characteristic.CurrentHumidifierDehumidifierState.DEHUMIDIFYING;
    } else if (c_humidifier === STATUS.ON || c_dehumidifier === STATUS.ON) {
      return this.Characteristic.CurrentHumidifierDehumidifierState.IDLE;
    } else {
      return this.Characteristic.CurrentHumidifierDehumidifierState.INACTIVE;
    }
  };
}

class HumidifierTargetState extends ThermostatCharacteristicWrapper {
  ctype = this.Characteristic.TargetHumidifierDehumidifierState;
  // Undo a humidifier-only limit kept in Homebridge's accessory cache.
  props = {validValues: [0, 1, 2]};
  get = async () => {
    const activity_name = await this.getActivity();
    const [humidifier, dehumidifier] = await Promise.all([
      this.system.config.getActivityHumidifierState(activity_name),
      this.system.config.getActivityDehumidifierState(activity_name),
    ]);
    const choice = this.system.config.getHumidifierChoice(activity_name).target;
    if (humidifier === STATUS.ON && dehumidifier === STATUS.OFF) {
      return this.Characteristic.TargetHumidifierDehumidifierState.HUMIDIFIER;
    } else if (humidifier === STATUS.ON && choice === 'humidify' &&
      this.system.config.isHomeHumidityProfile(activity_name)) {
      // Home always dehumidifies, so humidifier on reads as Auto unless
      // "Humidifier" was the mode chosen.
      return this.Characteristic.TargetHumidifierDehumidifierState.HUMIDIFIER;
    } else if (humidifier === STATUS.OFF && dehumidifier === STATUS.ON) {
      return this.Characteristic.TargetHumidifierDehumidifierState.DEHUMIDIFIER;
    } else {
      // Both on or both off - return auto mode
      return this.Characteristic.TargetHumidifierDehumidifierState.HUMIDIFIER_OR_DEHUMIDIFIER;
    }
  };

  set = async (value) => {
    const activity_name = await this.getActivity();
    let humidifier: string;
    let dehumidifier: string;

    switch (value) {
      case this.Characteristic.TargetHumidifierDehumidifierState.HUMIDIFIER:
        humidifier = STATUS.ON;
        dehumidifier = STATUS.OFF;
        break;
      case this.Characteristic.TargetHumidifierDehumidifierState.DEHUMIDIFIER:
        humidifier = STATUS.OFF;
        dehumidifier = STATUS.ON;
        break;
      case this.Characteristic.TargetHumidifierDehumidifierState.HUMIDIFIER_OR_DEHUMIDIFIER:
      default:
        humidifier = STATUS.ON;
        dehumidifier = STATUS.ON;
        break;
    }

    this.system.config.setHumidifierChoice(activity_name, {
      target: humidifier === STATUS.ON ? (dehumidifier === STATUS.ON ? 'auto' : 'humidify') : 'dehumidify',
      off: false,
    });
    await this.system.config.setHumidityConfig(activity_name, humidifier, dehumidifier);
  };
}

class TargetDehumidifyPoint extends ThermostatCharacteristicWrapper {
  ctype = this.Characteristic.RelativeHumidityDehumidifierThreshold;
  // Owner's manual: Home cooling humidity is 46-58% in 2% steps; Away and
  // Vacation are 55, 60 or 65% (or none). The model converts and rounds to the
  // nearest value the current profile accepts. minStep 1 avoids conflicts with
  // the humidifier's 5% steps on the same slider.
  props = {minValue: 46, maxValue: 65, minStep: 1};
  default_value = 58;

  get = async () => {
    return await this.system.config.getActivityDehumidifierTarget(await this.getActivity());
  };

  set = async (value) => {
    await this.system.config.setHumidityConfig(
      await this.getActivity(),
      undefined,
      undefined,
      undefined,
      Number(value),
    );
  };
}

class TargetHumidifyPoint extends ThermostatCharacteristicWrapper {
  ctype = this.Characteristic.RelativeHumidityHumidifierThreshold;
  // API only accepts 5, 10, 15, 20, 25, 30, 35, 40, 45 (5% steps) but we use minStep: 1
  // to match dehumidifier on the same slider. Rounding in get/set handles alignment.
  props = {minValue: 5, maxValue: 45, minStep: 1};
  default_value = 35;

  get = async () => {
    const activity_name = await this.getActivity();
    // Model returns actual percentage (5-45%)
    const target = await this.system.config.getActivityHumidifierTarget(activity_name);
    // Round to nearest valid step (5, 10, 15, 20, 25, 30, 35, 40, 45)
    const clamped = Math.min(45, Math.max(5, target));
    return Math.round(clamped / 5) * 5;
  };

  set = async (value) => {
    const activity_name = await this.getActivity();
    // Round to nearest valid step (5, 10, 15, 20, 25, 30, 35, 40, 45)
    const clamped = Math.min(45, Math.max(5, Number(value)));
    const rounded = Math.round(clamped / 5) * 5;
    // setHumidityConfig expects actual percentage
    await this.system.config.setHumidityConfig(
      activity_name,
      undefined,
      undefined,
      rounded,
    );
  };
}


// Humidifier only: the tile controls the whole-house humidifier and nothing
// else. Dehumidifying is the air conditioner's cooling humidity setting, so
// it is left out of this tile.
class HumidifierOnlyActive extends ThermostatCharacteristicWrapper {
  ctype = this.Characteristic.Active;
  get = async () => {
    const humidifier = await this.system.config.getActivityHumidifierState(await this.getActivity());
    return humidifier === STATUS.ON ? this.Characteristic.Active.ACTIVE : this.Characteristic.Active.INACTIVE;
  };

  set = async (value) => {
    const humidifier = value === this.Characteristic.Active.ACTIVE ? STATUS.ON : STATUS.OFF;
    await this.system.config.setHumidityConfig(await this.getActivity(), humidifier);
  };
}

class HumidifierOnlyCurrentState extends ThermostatCharacteristicWrapper {
  ctype = this.Characteristic.CurrentHumidifierDehumidifierState;
  get = async () => {
    const [running, humidifier] = await Promise.all([
      this.system.status.getHumidifier(),
      this.system.config.getActivityHumidifierState(await this.getActivity()),
    ]);
    if (humidifier !== STATUS.ON) {
      return this.Characteristic.CurrentHumidifierDehumidifierState.INACTIVE;
    }
    return running === STATUS.ON
      ? this.Characteristic.CurrentHumidifierDehumidifierState.HUMIDIFYING
      : this.Characteristic.CurrentHumidifierDehumidifierState.IDLE;
  };
}

class HumidifierOnlyTargetState extends ThermostatCharacteristicWrapper {
  ctype = this.Characteristic.TargetHumidifierDehumidifierState;
  // Humidifier is the only mode, so the Home app shows no mode picker.
  props = {minValue: 1, maxValue: 1, validValues: [1]};
  default_value = 1;
  get = async () => this.Characteristic.TargetHumidifierDehumidifierState.HUMIDIFIER;
  set = async () => {
    // Nothing to change: Active turns the humidifier on and off.
  };
}

class HumidifierOnlyTargetPoint extends TargetHumidifyPoint {
  // Bryant's humidify targets are 5-45% in 5% steps, as in the Bryant app.
  // The slider still runs 0-100%: the Home app shows the target as a share
  // of the slider's range (40 on a 0-45 slider read "Set to 88%"), so only a
  // 0-100 range shows the real number. Above 45% snaps back to 45%, Bryant's
  // top; 0% turns the humidifier off.
  props = {minValue: 0, maxValue: 100, minStep: 5};

  set = async (value) => {
    const activity_name = await this.getActivity();
    const percent = Number(value);
    if (percent <= 0) {
      this.log.info('Humidifier turned off from the HomeKit slider (0%).');
      await this.system.config.setHumidityConfig(activity_name, STATUS.OFF);
      return;
    }
    const rounded = Math.round(Math.min(45, Math.max(5, percent)) / 5) * 5;
    this.log.info(`Humidifier target from HomeKit: ${percent}% (set to ${rounded}%).`);
    await this.system.config.setHumidityConfig(activity_name, undefined, undefined, rounded);
  };
}

export class ThermostatRHService extends MultiWrapper {
  WRAPPERS = [
    CurrentRH,
  ];
}

export class HumidifierService extends MultiWrapper {
  WRAPPERS = [
    CurrentRH,
    HumidifierActive,
    HumidifierCurrentState,
    HumidifierTargetState,
    TargetHumidifyPoint,
    TargetDehumidifyPoint,
  ];
}

export class HumidifierOnlyService extends MultiWrapper {
  WRAPPERS = [
    CurrentRH,
    HumidifierOnlyActive,
    HumidifierOnlyCurrentState,
    HumidifierOnlyTargetState,
    HumidifierOnlyTargetPoint,
  ];
}
