import { CarrierInfinityHomebridgePlatform } from './platform';
import { AccessoryInformation } from './characteristics_base';
import { BaseAccessory } from './accessory_base';
import { VentilatorService } from './characteristics_ventilator';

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

    new AccessoryInformation(
      this.platform,
      this.accessory.context,
    ).wrap(
      this.accessory.getService(this.platform.Service.AccessoryInformation) ||
      this.accessory.addService(this.platform.Service.AccessoryInformation),
    );
  }
}
