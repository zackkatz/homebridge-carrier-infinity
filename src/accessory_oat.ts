import { Service } from 'homebridge';
import { CarrierInfinityHomebridgePlatform } from './platform';
import { AccessoryInformation, CharacteristicWrapper, MultiWrapper } from './characteristics_base';
import { convertSystemTemp2CharTemp } from './helpers';
import { BaseAccessory } from './accessory_base';

class OATSensorTemp extends CharacteristicWrapper {
  ctype = this.Characteristic.CurrentTemperature;
  get = async () => {
    return convertSystemTemp2CharTemp(
      await this.system.status.getOutdoorTemp(),
      'F', // The oat from the api is always in F (#97)
    );
  };
}

export class OutdoorTempSensorService extends MultiWrapper {
  WRAPPERS = [OATSensorTemp];
}

export class OutdoorTemperatureAccessory extends BaseAccessory {

  protected ID(context: Record<string, string>): string {
    return `OAT:${context.serialNumber}`;
  }

  constructor(
    platform: CarrierInfinityHomebridgePlatform,
    context: Record<string, string>,
  ) {
    super(platform, context);

    const service = this.accessory.getService(this.platform.Service.TemperatureSensor) ||
      this.accessory.addService(this.platform.Service.TemperatureSensor);
    new OutdoorTempSensorService(
      this.platform,
      this.accessory.context,
    ).wrap(service);
    this.applyName(service, context.name);

    const info = this.accessory.getService(this.platform.Service.AccessoryInformation) ||
      this.accessory.addService(this.platform.Service.AccessoryInformation);
    new AccessoryInformation(
      this.platform,
      this.accessory.context,
    ).wrap(info);
    // Homebridge sets this only when the accessory is first created
    info.setCharacteristic(this.platform.Characteristic.Name, context.name);

  }

  // The name can change in settings after the accessory is cached and paired.
  // ConfiguredName is what the Home app shows and follows when it changes.
  private applyName(service: Service, name: string): void {
    const configuredName = this.platform.Characteristic.ConfiguredName;
    if (!service.testCharacteristic(configuredName)) {
      service.addOptionalCharacteristic(configuredName);
    }
    service
      .setCharacteristic(this.platform.Characteristic.Name, name)
      .setCharacteristic(configuredName, name);
    if (this.accessory.displayName !== name) {
      this.accessory.displayName = name;
      this.platform.api.updatePlatformAccessories([this.accessory]);
    }
  }
}