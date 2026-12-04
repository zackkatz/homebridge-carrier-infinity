export const SYSTEM_MODE = {
  OFF: 'off',
  COOL: 'cool',
  HEAT: 'heat',
  AUTO: 'auto',
  FAN_ONLY: 'fanonly',
};

export const ACTIVITY = {
  HOME: 'home',
  AWAY: 'away',
  SLEEP: 'sleep',
  WAKE: 'wake',
  MANUAL: 'manual',
  VACATION: 'vacation',
};

export const FAN_MODE = {
  OFF: 'off',
  LOW: 'low',
  MED: 'med',
  HIGH: 'high',
};

export const STATUS = {
  ON: 'on',
  OFF: 'off',
};

export const SUBSCRIPTION = {
  CONFIG: 'updated_config',
  STATUS: 'updated_status',
  PROFILE: 'updated_system_profile',
  CONFIG_MUTATE: 'mutate_config',
};
// Ventilator (air exchanger) speeds, slowest first. 'low50' is low speed for
// half the time; 'low100' is low speed all the time.
export const VENTILATOR_SPEEDS = ['low50', 'low100', 'med', 'high'];

// The mode the Carrier/Bryant apps use for a ventilator that is on.
export const VENTILATOR_ON_MODE = 'manual';
