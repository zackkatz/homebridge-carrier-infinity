import { CarrierInfinityHomebridgePlatform } from './platform';
import { AccessoryInformation, safeSetProps } from './characteristics_base';
import { BaseAccessory } from './accessory_base';
import { VentilatorService, ventilatorSpeeds } from './characteristics_ventilator';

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
    new VentilatorService(this.platform, this.accessory.context).wrap(service);

    // Size the speed slider to the system's speed set (six or three)
    ventilatorSpeeds(this.system, context.ventilatorSpeeds).then(speeds => {
      safeSetProps(
        service.getCharacteristic(this.platform.Characteristic.RotationSpeed),
        { minValue: 0, maxValue: speeds.length, minStep: 1 },
      );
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
}
