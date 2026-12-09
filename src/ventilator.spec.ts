/* eslint-disable @typescript-eslint/no-explicit-any */
import fs from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { mockService, MockCharacteristic, MockService, MockHapStatusError, mockAPI } from './__mocks__/homebridge';
import { mockSystemModel } from './__mocks__/system_model';
import { VentilatorService, VENTILATOR_MANUAL_EVENT, ventPercent2Speed, ventSpeed2Percent } from './characteristics_ventilator';
import { VentilatorAccessory, VENTILATOR_SUBTYPE } from './accessory_ventilator';
import { VentilatorAutoController, autoLevelFor, autoStepsFromConfig, DEFAULT_AUTO_STEPS } from './ventilator_auto';
import { convertCharLevel2SystemVentSpeed, convertSystemVentSpeed2CharLevel, detectVentilatorSpeeds } from './helpers';
import { VentilatorAuto } from './accessory_ventilator_auto';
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

describe('ventilator slider positions', () => {
  test('six speeds sit at their airflow: 10, 20, 30, 40, 70, 100%', () => {
    expect(SIX.map(speed => ventSpeed2Percent(speed, SIX))).toEqual([10, 20, 30, 40, 70, 100]);
    expect([10, 20, 30, 40, 70, 100].map(p => ventPercent2Speed(p, SIX))).toEqual(SIX);
  });

  test('a position between speeds snaps to the nearest, ties to the faster', () => {
    expect(ventPercent2Speed(50, SIX)).toBe('low100');
    expect(ventPercent2Speed(60, SIX)).toBe('med');
    expect(ventPercent2Speed(55, SIX)).toBe('med');
    expect(ventPercent2Speed(90, SIX)).toBe('high');
  });

  test('three speeds: 40/70/100%', () => {
    const three = ['low', 'med', 'high'];
    expect(three.map(speed => ventSpeed2Percent(speed, three))).toEqual([40, 70, 100]);
    expect(ventPercent2Speed(10, three)).toBe('low');
  });

  test('0% is off', () => {
    expect(ventPercent2Speed(0, SIX)).toBeNull();
  });
});

describe('VentilatorService', () => {
  let system: ReturnType<typeof mockSystemModel>;
  let service: any;

  beforeEach(() => {
    system = mockSystemModel();
    system.config.getVentilatorSpeedValues.mockResolvedValue(SIX);
    service = mockService();
    new VentilatorService(wrapPlatform(system) as any, context).wrap(service);
  });

  test('the slider moves in 10% steps', () => {
    const props = service.getCharacteristic(MockCharacteristic.RotationSpeed).setProps.mock.calls[0][0];
    expect(props).toEqual({ minValue: 0, maxValue: 100, minStep: 10 });
  });

  test('shows the profile speed when on', async () => {
    system.config.getActivityVentilator.mockResolvedValue(['manual', 'med']);
    expect(await readValue(service, MockCharacteristic.Active)).toBe(1);
    expect(await readValue(service, MockCharacteristic.RotationSpeed)).toBe(70);
  });

  test('shows off and 0% when the profile is off', async () => {
    system.config.getActivityVentilator.mockResolvedValue(['off', 'high']);
    expect(await readValue(service, MockCharacteristic.Active)).toBe(0);
    expect(await readValue(service, MockCharacteristic.RotationSpeed)).toBe(0);
  });

  test('uses the current activity profile', async () => {
    system.config.getZoneActivity.mockResolvedValue('away');
    await readValue(service, MockCharacteristic.Active);
    expect(system.config.getActivityVentilator).toHaveBeenCalledWith('away', context.zone);
  });

  test('setting a speed turns it on at that speed and announces a manual change', async () => {
    const manual = jest.fn();
    system.events.on(VENTILATOR_MANUAL_EVENT, manual);
    await setter(service, MockCharacteristic.RotationSpeed)(30);
    expect(system.config.setActivityVentilator).toHaveBeenCalledWith('home', true, 'low75', SIX);
    expect(manual).toHaveBeenCalled();
  });

  test('0% turns it off', async () => {
    await setter(service, MockCharacteristic.RotationSpeed)(0);
    expect(system.config.setActivityVentilator).toHaveBeenCalledWith('home', false, null, SIX);
  });

  test('Active off/on keeps the speed', async () => {
    await setter(service, MockCharacteristic.Active)(0);
    expect(system.config.setActivityVentilator).toHaveBeenLastCalledWith('home', false, null, SIX);
    await setter(service, MockCharacteristic.Active)(1);
    expect(system.config.setActivityVentilator).toHaveBeenLastCalledWith('home', true, null, SIX);
  });
});

describe('VentilatorAccessory', () => {
  let dir: string;
  let system: ReturnType<typeof mockSystemModel>;
  let platform: any;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(tmpdir(), 'vent-'));
    system = mockSystemModel();
    system.config.getVentilatorSpeedValues.mockResolvedValue(SIX);
    const api = mockAPI();
    api.user = { storagePath: () => dir };
    platform = {
      api, Service: MockService, Characteristic: MockCharacteristic,
      systems: { ABC123DEF456: system }, restored_accessories: {}, accessories: {},
    };
  });

  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  const fanOf = (vent: VentilatorAccessory) => (vent.accessory as any).getService(MockService.Fanv2);

  test('Smart controls Airthings and choosing fan Auto hands control to Bryant', async () => {
    const auto = new VentilatorAuto(platform, { ...context, name: 'Air Exchanger Auto' },
      { airthingsClientId: 'x', airthingsClientSecret: 'y' }, { readings: jest.fn().mockResolvedValue([]) } as any);
    const vent = new VentilatorAccessory(platform, { ...context, name: 'Air Exchanger' }, auto);
    const fan = fanOf(vent);
    const smart = vent.accessory.getServiceById(MockService.Switch, 'ventilator-smart');
    expect(smart?.displayName).toBe('Smart Fresh Air');
    await setter(smart, MockCharacteristic.On)(false);
    await setter(smart, MockCharacteristic.On)(true);
    expect(auto.isOn()).toBe(true);
    expect(await readValue(fan, MockCharacteristic.TargetFanState)).toBe(MockCharacteristic.TargetFanState.MANUAL);

    await setter(fan, MockCharacteristic.TargetFanState)(MockCharacteristic.TargetFanState.AUTO);
    expect(auto.isOn()).toBe(false);
    expect(smart?.getCharacteristic(MockCharacteristic.On).updateValue).toHaveBeenLastCalledWith(false);
    expect(system.config.setActivityVentilatorMode).toHaveBeenCalledWith('home', true, SIX);
    system.config.getActivityVentilator.mockResolvedValue(['auto', 'low']);
    expect(await readValue(fan, MockCharacteristic.TargetFanState)).toBe(MockCharacteristic.TargetFanState.AUTO);
    await setter(fan, MockCharacteristic.TargetFanState)(MockCharacteristic.TargetFanState.MANUAL);
    expect(system.config.setActivityVentilatorMode).toHaveBeenLastCalledWith('home', false, SIX);
  });

  test.each([['Air Exchanger Smart', 'Smart Fresh Air'], ['CO₂ Ventilation', 'Smart Fresh Air'], ['Vent Boost', 'Vent Boost']])(
    'keeps the switch identity when updating the display name %s', (oldName, newName) => {
      const uuid = platform.api.hap.uuid.generate('VENTILATOR:ABC123DEF456');
      const cached = platform.api.platformAccessory('Air Exchanger', uuid);
      const smart = cached.addService(MockService.Switch, 'Air Exchanger Smart', 'ventilator-smart');
      smart.getCharacteristic(MockCharacteristic.ConfiguredName).value = oldName;
      platform.restored_accessories[uuid] = cached;
      const automation = new VentilatorAuto(platform, context, { airthingsClientId: 'x', airthingsClientSecret: 'y' },
        { readings: jest.fn().mockResolvedValue([]) } as any);

      const vent = new VentilatorAccessory(platform, { ...context, name: 'Air Exchanger' }, automation);

      expect(vent.accessory.getServiceById(MockService.Switch, 'ventilator-smart')).toBe(smart);
      expect(smart.getCharacteristic(MockCharacteristic.ConfiguredName).value).toBe(newName);
    },
  );

  test('without Airthings configured, a cached Smart switch is removed and Bryant Auto stays available', () => {
    const uuid = platform.api.hap.uuid.generate('VENTILATOR:ABC123DEF456');
    const cached = platform.api.platformAccessory('Air Exchanger', uuid);
    const fan = cached.addService(MockService.Fanv2, 'Air Exchanger', VENTILATOR_SUBTYPE);
    const smart = cached.addService(MockService.Switch, 'Air Exchanger Smart', 'ventilator-smart');
    platform.restored_accessories[uuid] = cached;

    new VentilatorAccessory(platform, { ...context, name: 'Air Exchanger' });

    expect(cached.removeService).toHaveBeenCalledWith(smart);
    expect(fan.testCharacteristic(MockCharacteristic.TargetFanState)).toBe(true);
  });

  test('removes the speed switches from the previous version', () => {
    const uuid = platform.api.hap.uuid.generate('VENTILATOR:ABC123DEF456');
    const cached = platform.api.platformAccessory('Air Exchanger', uuid);
    cached.addService(MockService.Fanv2);
    cached.addService(MockService.Switch, 'Air Exchanger High', 'speed-high');
    platform.restored_accessories[uuid] = cached;

    new VentilatorAccessory(platform, { ...context, name: 'Air Exchanger' });

    expect(cached.services.some((s: any) => s.subtype === 'speed-high')).toBe(false);
  });

  // The Home app keeps the slider range it first saw for a control, so the
  // fan has its own identity (subtype).
  describe('fan identity', () => {
    const fans = (accessory: any) => accessory.services.filter((s: any) => s.UUID === 'Fanv2');

    function cachedWith(subtype?: string) {
      const uuid = platform.api.hap.uuid.generate('VENTILATOR:ABC123DEF456');
      const cached = platform.api.platformAccessory('Air Exchanger', uuid);
      const fan = subtype
        ? cached.addService(MockService.Fanv2, 'Air Exchanger', subtype)
        : cached.addService(MockService.Fanv2, 'Air Exchanger');
      cached.addService.mockClear();
      platform.restored_accessories[uuid] = cached;
      return { cached, fan };
    }

    test('replaces the fan cached without a subtype', () => {
      const { cached, fan } = cachedWith();
      new VentilatorAccessory(platform, { ...context, name: 'Air Exchanger' });

      expect(cached.removeService).toHaveBeenCalledTimes(1);
      expect(cached.removeService).toHaveBeenCalledWith(fan);
      const now = fans(cached);
      expect(now).toHaveLength(1);
      expect(now[0]).not.toBe(fan);
      expect(now[0].subtype).toBe(VENTILATOR_SUBTYPE);
      expect(platform.api.updatePlatformAccessories).toHaveBeenLastCalledWith([cached]);
    });

    test('the new fan has the 10% slider and its name', () => {
      const { cached } = cachedWith();
      new VentilatorAccessory(platform, { ...context, name: 'Air Exchanger' });
      const fan = fans(cached)[0];

      expect(fan.getCharacteristic(MockCharacteristic.RotationSpeed).setProps.mock.calls[0][0])
        .toEqual({ minValue: 0, maxValue: 100, minStep: 10 });
      expect(fan.addOptionalCharacteristic).toHaveBeenCalledWith(MockCharacteristic.ConfiguredName);
      expect(fan.setCharacteristic).toHaveBeenCalledWith(MockCharacteristic.Name, 'Air Exchanger');
      expect(fan.setCharacteristic).toHaveBeenCalledWith(MockCharacteristic.ConfiguredName, 'Air Exchanger');
    });

    test('keeps a fan already cached under the subtype, and a rename made in the Home app', () => {
      const { cached, fan } = cachedWith(VENTILATOR_SUBTYPE);
      fan.getCharacteristic(MockCharacteristic.ConfiguredName).value = 'Fresh Air';
      new VentilatorAccessory(platform, { ...context, name: 'Air Exchanger' });

      expect(cached.removeService).not.toHaveBeenCalled();
      expect(cached.addService).not.toHaveBeenCalledWith(MockService.Fanv2, expect.anything(), expect.anything());
      expect(fans(cached)).toEqual([fan]);
      expect(fan.setCharacteristic).not.toHaveBeenCalledWith(MockCharacteristic.ConfiguredName, expect.anything());
    });

    test('a new accessory gets the fan under the subtype', () => {
      const vent = new VentilatorAccessory(platform, { ...context, name: 'Air Exchanger' });
      expect(fans(vent.accessory).map((s: any) => s.subtype)).toEqual([VENTILATOR_SUBTYPE]);
    });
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
  function fakeHttp(results: any[], devices: any[] | Error = []) {
    return {
      post: jest.fn().mockResolvedValue({ data: { access_token: 'tok', expires_in: 3600 } }),
      get: jest.fn((url: string): Promise<any> => {
        if (url.endsWith('/accounts')) {
          return Promise.resolve({ data: { accounts: [{ id: 'acc1' }] } });
        }
        if (url.endsWith('/accounts/acc1/devices')) {
          return devices instanceof Error ? Promise.reject(devices) : Promise.resolve({ data: { devices } });
        }
        if (url.includes('/accounts/acc1/sensors')) {
          return Promise.resolve({ data: { results, hasNext: false, totalPages: 1 } });
        }
        return Promise.reject(new Error(`unexpected ${url}`));
      }),
    };
  }

  const ago = (minutes: number) => new Date(Date.now() - minutes * 60000).toISOString();

  test('returns fresh CO2 readings only from CO2 sensors', async () => {
    const http = fakeHttp(
      [
        { serialNumber: '1', sensors: [{ sensorType: 'co2', value: 615 }, { sensorType: 'temp', value: 21 }], recorded: ago(1) },
        { serialNumber: '2', sensors: [{ sensorType: 'temp', value: 18 }], recorded: ago(1) },
        { serialNumber: '3', sensors: [{ sensorType: 'co2', value: 493 }], recorded: ago(2) },
        { serialNumber: '4', sensors: [{ sensorType: 'co2', value: 900 }], recorded: ago(60) },
        { serialNumber: '5', sensors: [{ sensorType: 'co2', value: 700 }] },
      ],
      [{ serialNumber: '1', name: 'Office' }, { serialNumber: '3', name: 'Bedroom' }],
    );
    const client = new AirthingsClient('id', 'secret', 30, http as any);
    const readings = await client.readings();
    expect(readings.map(r => [r.name, r.co2])).toEqual([['Office', 615], ['Bedroom', 493]]);
    expect(http.post).toHaveBeenCalledTimes(1);
    expect(http.post.mock.calls[0][1]).toContain('grant_type=client_credentials');
  });

  test('treats timestamps without a timezone as UTC and drops stale or future readings', async () => {
    const http = fakeHttp([
      { serialNumber: '1', sensors: [{ sensorType: 'co2', value: 615 }], recorded: ago(4).slice(0, -1) },
      { serialNumber: '2', sensors: [{ sensorType: 'co2', value: 900 }], recorded: ago(31).slice(0, -1) },
      { serialNumber: '3', sensors: [{ sensorType: 'co2', value: 950 }], recorded: ago(-5) },
      { serialNumber: '4', sensors: [{ sensorType: 'co2', value: 700 }], recorded: 'invalid' },
      { serialNumber: '5', sensors: [{ sensorType: 'co2', value: 520 }], recorded: ago(-58).replace(/Z$/, '+01:00') },
    ]);
    const readings = await new AirthingsClient('id', 'secret', 30, http as any).readings();
    expect(readings).toEqual([
      { name: '1', co2: 615, ageMinutes: 4 },
      { name: '5', co2: 520, ageMinutes: 2 },
    ]);
  });

  test('each later check is a single request', async () => {
    const http = fakeHttp([{ serialNumber: '1', sensors: [{ sensorType: 'co2', value: 615 }], recorded: ago(1) }]);
    const client = new AirthingsClient('id', 'secret', 30, http as any);
    await client.readings(); // looks up the account and device names once
    http.get.mockClear();
    await client.readings();
    expect(http.get).toHaveBeenCalledTimes(1);
    expect(http.get.mock.calls[0][0]).toBe('https://consumer-api.airthings.com/v1/accounts/acc1/sensors?unit=metric');
  });

  test('falls back to serial numbers when names are unavailable', async () => {
    const http = fakeHttp([{ serialNumber: '7', sensors: [{ sensorType: 'co2', value: 640 }], recorded: ago(1) }], new Error('429'));
    const readings = await new AirthingsClient('id', 'secret', 30, http as any).readings();
    expect(readings).toEqual([{ name: '7', co2: 640, ageMinutes: 1 }]);
  });
});

describe('VentilatorAuto', () => {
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

  const make = () => new VentilatorAuto(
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

  test('switches from Bryant Auto to the CO2 speed even when the levels match', async () => {
    readings.mockResolvedValue([{ name: 'Office', co2: 750, ageMinutes: 1 }]);
    system.config.getActivityVentilator.mockResolvedValue(['auto', 'low']);
    await make().tick();
    expect(system.config.setActivityVentilator).toHaveBeenCalledWith('home', true, 'low100', SIX);
  });

  test('ignores a CO2 response that arrives after the fan mode changes', async () => {
    const auto = make();
    readings.mockImplementation(async () => {
      system.events.emit(VENTILATOR_MANUAL_EVENT);
      return [{ name: 'Office', co2: 950, ageMinutes: 1 }];
    });
    await auto.tick();
    expect(readings).toHaveBeenCalled();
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
