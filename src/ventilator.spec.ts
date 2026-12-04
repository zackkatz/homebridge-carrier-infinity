/* eslint-disable @typescript-eslint/no-explicit-any */
import fs from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { mockService, MockCharacteristic, MockService, MockHapStatusError, mockAPI } from './__mocks__/homebridge';
import { mockSystemModel } from './__mocks__/system_model';
import { VentilatorService, VentilatorSpeedSwitch, VENTILATOR_MANUAL_EVENT } from './characteristics_ventilator';
import { VentilatorAccessory } from './accessory_ventilator';
import { VentilatorAutoController, autoLevelFor, autoStepsFromConfig, DEFAULT_AUTO_STEPS } from './ventilator_auto';
import { convertCharLevel2SystemVentSpeed, convertSystemVentSpeed2CharLevel, detectVentilatorSpeeds } from './helpers';
import { VentilatorAutoAccessory } from './accessory_ventilator_auto';
import { AirthingsClient } from './api/airthings';

jest.mock('./helper_logging', () => ({
  PrefixLogger: jest.fn().mockImplementation(() => ({
    info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), log: jest.fn(), success: jest.fn(),
  })),
}));

const SIX = ['low25', 'low50', 'low75', 'low100', 'med', 'high'];

const context = { serialNumber: 'ABC123DEF456', name: 'Ventilator', zone: '1', holdBehavior: 'forever', holdArgument: '' };

function wrapPlatform(system: any) {
  return {
    api: { hap: { Service: MockService, Characteristic: MockCharacteristic, HapStatusError: MockHapStatusError, HAPStatus: {} } },
    systems: { ABC123DEF456: system },
  };
}

async function flushAsync() {
  for (let i = 0; i < 5; i++) {
    await new Promise(resolve => process.nextTick(resolve));
    await new Promise(resolve => setImmediate(resolve));
  }
}

async function readValue(service: any, charConst: any) {
  const char = service.getCharacteristic(charConst);
  char.onGet.mock.calls[0][0]();
  await flushAsync();
  const calls = char.updateValue.mock.calls;
  return calls[calls.length - 1][0];
}

const setter = (service: any, charConst: any) => service.getCharacteristic(charConst).onSet.mock.calls[0][0];

describe('ventilator speed conversion', () => {
  test.each([
    ['low25', 1], ['low50', 2], ['low75', 3], ['low100', 4], ['med', 5], ['high', 6],
    ['low', 4], ['weird', 3],
  ])('%s -> level %i', (speed, level) => {
    expect(convertSystemVentSpeed2CharLevel(speed as string)).toBe(level);
  });
  test.each([[1, 'low25'], [2, 'low50'], [3, 'low75'], [4, 'low100'], [5, 'med'], [6, 'high'], [9, 'high'], [0.4, 'low25']])(
    'level %d -> %s', (level, speed) => {
      expect(convertCharLevel2SystemVentSpeed(level as number)).toBe(speed);
    });
});

describe('ventilator speed set detection', () => {
  test('six speeds when any lowNN value is saved', () => {
    expect(detectVentilatorSpeeds(['med', 'low50'])).toEqual(['low25', 'low50', 'low75', 'low100', 'med', 'high']);
  });
  test('three speeds for plain low/med/high or anything ambiguous', () => {
    expect(detectVentilatorSpeeds(['low', 'high'])).toEqual(['low', 'med', 'high']);
    expect(detectVentilatorSpeeds(['med', 'high'])).toEqual(['low', 'med', 'high']);
    expect(detectVentilatorSpeeds([])).toEqual(['low', 'med', 'high']);
  });
  test('the ventilatorSpeeds option overrides detection', () => {
    expect(detectVentilatorSpeeds(['low'], 'six')).toHaveLength(6);
    expect(detectVentilatorSpeeds(['low50'], 'three')).toHaveLength(3);
    expect(detectVentilatorSpeeds(['low50'], 'auto')).toHaveLength(6);
  });
  test('three-speed conversion', () => {
    const three = ['low', 'med', 'high'];
    expect(convertSystemVentSpeed2CharLevel('med', three)).toBe(2);
    expect(convertSystemVentSpeed2CharLevel('low50', three)).toBe(1);
    expect(convertCharLevel2SystemVentSpeed(3, three)).toBe('high');
    expect(convertCharLevel2SystemVentSpeed(6, three)).toBe('high');
  });
});

describe('VentilatorService', () => {
  test('the fan has on/off only', async () => {
    const system = mockSystemModel();
    system.config.getActivityVentilator.mockResolvedValue(['manual', 'med']);
    const service = mockService();
    new VentilatorService(wrapPlatform(system) as any, context).wrap(service);
    expect(await readValue(service, MockCharacteristic.Active)).toBe(1);
    expect(service.getCharacteristic).not.toHaveBeenCalledWith(MockCharacteristic.RotationSpeed);
  });

  test('Active off/on keeps the speed', async () => {
    const system = mockSystemModel();
    system.config.getVentilatorSpeedValues.mockResolvedValue(SIX);
    const service = mockService();
    new VentilatorService(wrapPlatform(system) as any, context).wrap(service);
    await setter(service, MockCharacteristic.Active)(0);
    expect(system.config.setActivityVentilator).toHaveBeenLastCalledWith('home', false, null, SIX);
    await setter(service, MockCharacteristic.Active)(1);
    expect(system.config.setActivityVentilator).toHaveBeenLastCalledWith('home', true, null, SIX);
  });
});

describe('VentilatorSpeedSwitch', () => {
  let system: ReturnType<typeof mockSystemModel>;

  const speedSwitch = (speed: string) => {
    const service = mockService();
    new VentilatorSpeedSwitch(wrapPlatform(system) as any, context, speed).wrap(service);
    return service;
  };

  beforeEach(() => {
    system = mockSystemModel();
    system.config.getVentilatorSpeedValues.mockResolvedValue(SIX);
  });

  test('only the current speed is on', async () => {
    system.config.getActivityVentilator.mockResolvedValue(['manual', 'med']);
    expect(await readValue(speedSwitch('med'), MockCharacteristic.On)).toBe(true);
    expect(await readValue(speedSwitch('high'), MockCharacteristic.On)).toBe(false);
  });

  test('all are off when the ventilator is off', async () => {
    system.config.getActivityVentilator.mockResolvedValue(['off', 'med']);
    expect(await readValue(speedSwitch('med'), MockCharacteristic.On)).toBe(false);
  });

  test('uses the current activity profile', async () => {
    system.config.getZoneActivity.mockResolvedValue('away');
    await readValue(speedSwitch('med'), MockCharacteristic.On);
    expect(system.config.getActivityVentilator).toHaveBeenCalledWith('away');
  });

  test('turning one on runs at that speed and announces a manual change', async () => {
    const manual = jest.fn();
    system.events.on(VENTILATOR_MANUAL_EVENT, manual);
    await setter(speedSwitch('high'), MockCharacteristic.On)(true);
    expect(system.config.setActivityVentilator).toHaveBeenCalledWith('home', true, 'high', SIX);
    expect(manual).toHaveBeenCalled();
  });

  test('turning off the current speed turns the ventilator off', async () => {
    system.config.getActivityVentilator.mockResolvedValue(['manual', 'med']);
    await setter(speedSwitch('med'), MockCharacteristic.On)(false);
    expect(system.config.setActivityVentilator).toHaveBeenCalledWith('home', false, null, SIX);
  });

  test('turning off a speed that is not running changes nothing', async () => {
    const manual = jest.fn();
    system.events.on(VENTILATOR_MANUAL_EVENT, manual);
    system.config.getActivityVentilator.mockResolvedValue(['manual', 'med']);
    await setter(speedSwitch('high'), MockCharacteristic.On)(false);
    expect(system.config.setActivityVentilator).not.toHaveBeenCalled();
    expect(manual).not.toHaveBeenCalled();
  });

  test('on a three-speed system, a six-speed value shows as the matching speed', async () => {
    system.config.getVentilatorSpeedValues.mockResolvedValue(['low', 'med']);
    system.config.getActivityVentilator.mockResolvedValue(['manual', 'low50']);
    expect(await readValue(speedSwitch('low'), MockCharacteristic.On)).toBe(true);
  });
});

describe('VentilatorAccessory', () => {
  let system: ReturnType<typeof mockSystemModel>;
  let platform: any;

  beforeEach(() => {
    system = mockSystemModel();
    system.config.getVentilatorSpeedValues.mockResolvedValue(SIX);
    platform = {
      api: mockAPI(), Service: MockService, Characteristic: MockCharacteristic,
      systems: { ABC123DEF456: system }, restored_accessories: {}, accessories: {},
    };
  });

  test('adds a named switch for each speed', async () => {
    const vent = new VentilatorAccessory(platform, { ...context, name: 'Air Exchanger' });
    await flushAsync();
    const names = (vent.accessory as any).services
      .filter((s: any) => s.subtype?.startsWith('speed-'))
      .map((s: any) => s.displayName);
    expect(names).toEqual([
      'Air Exchanger Low 25', 'Air Exchanger Low 50', 'Air Exchanger Low 75',
      'Air Exchanger Low 100', 'Air Exchanger Medium', 'Air Exchanger High',
    ]);
  });

  test('removes the old speed slider and switches for speeds the system lacks', async () => {
    const uuid = platform.api.hap.uuid.generate('VENTILATOR:ABC123DEF456');
    const cached = platform.api.platformAccessory('Air Exchanger', uuid);
    const fan = cached.addService(MockService.Fanv2);
    fan.getCharacteristic(MockCharacteristic.RotationSpeed);
    cached.addService(MockService.Switch, 'Air Exchanger Low', 'speed-low');
    platform.restored_accessories[uuid] = cached;

    new VentilatorAccessory(platform, { ...context, name: 'Air Exchanger' });
    await flushAsync();

    expect(fan.testCharacteristic(MockCharacteristic.RotationSpeed)).toBe(false);
    expect(cached.services.some((s: any) => s.subtype === 'speed-low')).toBe(false);
    expect(cached.services.some((s: any) => s.subtype === 'speed-high')).toBe(true);
  });
});

describe('VentilatorAutoController', () => {
  test('maps CO2 to the default steps (one speed per 100 ppm from 400)', () => {
    expect(autoLevelFor(350, DEFAULT_AUTO_STEPS)).toBe(0);
    expect(autoLevelFor(400, DEFAULT_AUTO_STEPS)).toBe(1);
    expect(autoLevelFor(550, DEFAULT_AUTO_STEPS)).toBe(2);
    expect(autoLevelFor(615, DEFAULT_AUTO_STEPS)).toBe(3);
    expect(autoLevelFor(750, DEFAULT_AUTO_STEPS)).toBe(4);
    expect(autoLevelFor(899, DEFAULT_AUTO_STEPS)).toBe(5);
    expect(autoLevelFor(1400, DEFAULT_AUTO_STEPS)).toBe(6);
  });

  test('steps up at once and down only after two low readings past the deadband', () => {
    const c = new VentilatorAutoController();
    expect(c.decide(950, 1)).toBe(6);
    expect(c.decide(615, 6)).toBe(6);
    expect(c.decide(615, 6)).toBe(3);
    expect(c.decide(580, 3)).toBe(3); // inside the 50 ppm band below 600
    expect(c.decide(540, 3)).toBe(3);
    expect(c.decide(560, 3)).toBe(3); // back in the band resets the count
    expect(c.decide(540, 3)).toBe(3);
    expect(c.decide(530, 3)).toBe(2);
  });

  test('falls back to the default steps when given none', () => {
    expect(new VentilatorAutoController([]).decide(615, 3)).toBe(3);
  });

  test('reads config steps by speed name', () => {
    expect(autoStepsFromConfig([
      { from: 0, speed: 'off' }, { from: 400, speed: 'low25' }, { from: 900, speed: 'high' }, { from: 1000, speed: 'turbo' },
    ])).toEqual([{ from: 0, level: 0 }, { from: 400, level: 1 }, { from: 900, level: 6 }]);
    expect(autoStepsFromConfig([{ from: 400, speed: 'low' }, { from: 800, speed: 'high' }], ['low', 'med', 'high']))
      .toEqual([{ from: 400, level: 1 }, { from: 800, level: 3 }]);
  });
});

describe('AirthingsClient', () => {
  function fakeHttp(devices: any[], samples: Record<string, any>) {
    return {
      post: jest.fn().mockResolvedValue({ data: { access_token: 'tok', expires_in: 3600 } }),
      get: jest.fn((url: string) => {
        if (url.endsWith('/devices')) {
          return Promise.resolve({ data: { devices } });
        }
        const id = url.split('/devices/')[1].split('/')[0];
        return samples[id] instanceof Error ? Promise.reject(samples[id]) : Promise.resolve({ data: { data: samples[id] } });
      }),
    };
  }

  test('returns fresh CO2 readings only from CO2 sensors', async () => {
    const now = Date.now() / 1000;
    const http = fakeHttp(
      [
        { id: 1, sensors: ['co2', 'temp'], segment: { name: 'Office' } },
        { id: 2, sensors: ['temp'], segment: { name: 'Basement' } },
        { id: 3, sensors: ['co2'], segment: { name: 'Bedroom' } },
        { id: 4, sensors: ['co2'], segment: { name: 'Old' } },
        { id: 5, sensors: ['co2'], segment: { name: 'Broken' } },
      ],
      { 1: { co2: 615, time: now - 60 }, 3: { co2: 493, time: now - 120 }, 4: { co2: 900, time: now - 3600 }, 5: new Error('500') },
    );
    const client = new AirthingsClient('id', 'secret', 30, http as any);
    const readings = await client.readings();
    expect(readings.map(r => [r.name, r.co2])).toEqual([['Office', 615], ['Bedroom', 493]]);
    expect(http.post).toHaveBeenCalledTimes(1);
    expect(http.post.mock.calls[0][1]).toContain('grant_type=client_credentials');
  });
});

describe('VentilatorAutoAccessory', () => {
  let dir: string;
  let system: ReturnType<typeof mockSystemModel>;
  let platform: any;
  let readings: jest.Mock;

  beforeEach(() => {
    jest.useFakeTimers();
    dir = fs.mkdtempSync(path.join(tmpdir(), 'vent-auto-'));
    system = mockSystemModel();
    const api = mockAPI();
    api.user = { storagePath: () => dir };
    platform = {
      api, Service: MockService, Characteristic: MockCharacteristic,
      systems: { ABC123DEF456: system }, restored_accessories: {}, accessories: {},
    };
    readings = jest.fn().mockResolvedValue([{ name: 'Office', co2: 950, ageMinutes: 1 }]);
  });

  afterEach(() => {
    jest.useRealTimers();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const make = () => new VentilatorAutoAccessory(
    platform, { ...context, name: 'Ventilator Auto' },
    { airthingsClientId: 'x', airthingsClientSecret: 'y' },
    { readings } as any,
  );

  test('is on by default and speeds up from the highest CO2', async () => {
    system.config.getActivityVentilator.mockResolvedValue(['manual', 'low100']);
    const auto = make();
    await auto.tick();
    expect(system.config.setActivityVentilator).toHaveBeenCalledWith('home', true, 'high', SIX);
  });

  test('leaves the speed alone when it already matches', async () => {
    readings.mockResolvedValue([{ name: 'Office', co2: 615, ageMinutes: 1 }]);
    system.config.getActivityVentilator.mockResolvedValue(['manual', 'low75']);
    await make().tick();
    expect(system.config.setActivityVentilator).not.toHaveBeenCalled();
  });

  test('does nothing without fresh readings', async () => {
    readings.mockResolvedValue([]);
    await make().tick();
    expect(system.config.setActivityVentilator).not.toHaveBeenCalled();
  });

  test('a manual change turns Auto off and the state survives a restart', async () => {
    make();
    system.events.emit(VENTILATOR_MANUAL_EVENT);
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'carrier-infinity-ventilator-auto-ABC123DEF456.json'), 'utf8')).on).toBe(false);
    system.events.removeAllListeners();
    const again = make();
    await again.tick();
    expect(readings).not.toHaveBeenCalled();
  });

  test('a speed changed elsewhere after the grace period turns Auto off', async () => {
    readings.mockResolvedValue([{ name: 'Office', co2: 615, ageMinutes: 1 }]);
    system.config.getActivityVentilator.mockResolvedValue(['manual', 'low75']);
    const auto = make();
    await auto.tick(); // records Low 75% as Auto's level
    system.config.getActivityVentilator.mockResolvedValue(['manual', 'high']);
    jest.setSystemTime(Date.now() + 5 * 60 * 1000);
    await auto.tick();
    expect(system.config.setActivityVentilator).not.toHaveBeenCalled();
    expect(fs.readFileSync(path.join(dir, 'carrier-infinity-ventilator-auto-ABC123DEF456.json'), 'utf8')).toContain('false');
  });
});
