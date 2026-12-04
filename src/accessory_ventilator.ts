import { CarrierInfinityHomebridgePlatform } from './platform';
import { AccessoryInformation } from './characteristics_base';
import { BaseAccessory } from './accessory_base';
import { VentilatorService, VentilatorSpeedSwitch, ventilatorSpeedLabel, ventilatorSpeeds } from './characteristics_ventilator';

export class VentilatorAccessory extends BaseAccessory {

  protected ID(context: Record<string, string>): string {
    return `VENTILATOR:${context.serialNumber}`;
  }

  constructor(
    platform: CarrierInfinityHomebridgePlatform,
    context: Record<string, string>,
  ) {
    super(platform, context);

    const service = this.accessory.getService(this.platform.Service.Fanv2) ||
      this.accessory.addService(this.platform.Service.Fanv2, context.name);
    service.setCharacteristic(this.platform.Characteristic.Name, context.name);
    // Speeds are switches now; a cached fan may still have the old slider
    const rotation = this.platform.Characteristic.RotationSpeed;
    if (service.testCharacteristic(rotation)) {
      service.removeCharacteristic(service.getCharacteristic(rotation));
    }
    new VentilatorService(this.platform, this.accessory.context).wrap(service);

    ventilatorSpeeds(this.system, context.ventilatorSpeeds).then(speeds => {
      this.addSpeedSwitches(context.name, speeds);
      this.log.info(`Ventilator speeds: ${speeds.join(', ')}`);
    }).catch(e => this.log.debug('Could not detect ventilator speeds:', String(e)));

    new AccessoryInformation(
      this.platform,
      this.accessory.context,
    ).wrap(
      this.accessory.getService(this.platform.Service.AccessoryInformation) ||
      this.accessory.addService(this.platform.Service.AccessoryInformation),
    );
  }

  // One switch per speed, named in the Home app. Switches for speeds the
  // system no longer has (six-speed vs three-speed) are removed.
  private addSpeedSwitches(baseName: string, speeds: string[]): void {
    const wanted = new Set(speeds.map(speed => `speed-${speed}`));
    for (const old of [...this.accessory.services]) {
      if (old.subtype?.startsWith('speed-') && !wanted.has(old.subtype)) {
        this.accessory.removeService(old);
      }
    }
    const configuredName = this.platform.Characteristic.ConfiguredName;
    for (const speed of speeds) {
      const name = `${baseName} ${ventilatorSpeedLabel(speed)}`;
      const sw = this.useService(this.platform.Service.Switch, name, `speed-${speed}`);
      if (!sw.testCharacteristic(configuredName)) {
        sw.addOptionalCharacteristic(configuredName);
      }
      sw.setCharacteristic(this.platform.Characteristic.Name, name).setCharacteristic(configuredName, name);
      new VentilatorSpeedSwitch(this.platform, this.accessory.context, speed).wrap(sw);
    }
    this.platform.api.updatePlatformAccessories([this.accessory]);
  }
}
