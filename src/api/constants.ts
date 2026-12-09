export const SYSTEM_MODE = {
  OFF: 'off',
  COOL: 'cool',
  HEAT: 'heat',
  AUTO: 'auto',
  FAN_ONLY: 'fanonly',
};

// GraphQL uses spaces here. The separate REST API uses iduOnly and oduOnly.
export const GRAPHQL_HEAT_SOURCE = {
  SYSTEM: 'system',
  FURNACE_ONLY: 'idu only',
  HEAT_PUMP_ONLY: 'odu only',
} as const;

export type GraphQLHeatSource = typeof GRAPHQL_HEAT_SOURCE[keyof typeof GRAPHQL_HEAT_SOURCE];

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
// Ventilator (air exchanger) speeds in MANUAL mode, slowest first, from the
// Evolution Connex / Infinity owner's manual: Low 25%, Low 50%, Low 75%,
// Low 100% (percent of each hour at low speed), Medium, High.
export const VENTILATOR_SPEEDS = ['low25', 'low50', 'low75', 'low100', 'med', 'high'];

// Older systems (and AUTO mode, where the speed is the maximum the system may
// use) have three speeds.
export const VENTILATOR_THREE_SPEEDS = ['low', 'med', 'high'];
export const VENTILATOR_AUTO_SPEEDS = VENTILATOR_THREE_SPEEDS;

export const VENTILATOR_MODE = {
  OFF: 'off',
  MANUAL: 'manual',
  AUTO: 'auto',
};

// Away/Vacation cooling humidity codes (Home uses 1-7 = 46-58%).
// 12 = 55%, 13 = 60%, 14 = 65%, 15 = None (no dehumidification); 3 = 50% on
// some systems.
export const AWAY_DEHUMIDIFY_CODES: Record<number, number> = { 3: 50, 12: 55, 13: 60, 14: 65 };
export const AWAY_DEHUMIDIFY_NONE = 15;
