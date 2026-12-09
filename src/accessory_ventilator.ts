import { CarrierInfinityHomebridgePlatform } from './platform';
import { AccessoryInformation } from './characteristics_base';
import { BaseAccessory } from './accessory_base';
import { VentilatorService, ventilatorSpeeds } from './characteristics_ventilator';
import { VentilatorAuto } from './accessory_ventilator_auto';

// Identity of the fan service. Change it whenever the speed slider's range
// changes: the Home app keeps the range it first saw for a control, and a new
// subtype makes it a new control (see replaceService).
export const VENTILATOR_SUBTYPE = 'ventilator-v2';
const SMART_SUBTYPE = 'ventilator-smart';

export class VentilatorAccessory extends BaseAccessory {

  static accessoryId(serialNumber: string): string {
    return `VENTILATOR:${serialNumber}`;
  }

  protected ID(context: Record<string, string>): string {
    return VentilatorAccessory.accessoryId(context.serialNumber);
  }

  constructor(
    platform: CarrierInfinityHomebridgePlatform,
    context: Record<string, string>,
    auto?: VentilatorAuto,
  ) {
    super(platform, context);

    const service = this.replaceService(this.platform.Service.Fanv2, context.name, VENTILATOR_SUBTYPE);
    this.nameService(service, context.name);
    this.removeSpeedSwitches();
    new VentilatorService(this.platform, this.accessory.context).wrap(service);
    this.setupSmart(auto);

    ventilatorSpeeds(this.system, context.ventilatorSpeeds).then(speeds => {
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

  private setupSmart(auto?: VentilatorAuto): void {
    const { Switch } = this.platform.Service;
    const cached = this.accessory.getServiceById(Switch, SMART_SUBTYPE);
    if (!auto) {
      if (cached) {
        this.accessory.removeService(cached);
        this.platform.api.updatePlatformAccessories([this.accessory]);
      }
      return;
    }
    const name = 'Smart Fresh Air';
    const service = cached || this.useService(Switch, name, SMART_SUBTYPE);
    const configuredName = this.platform.Characteristic.ConfiguredName;
    const previousName = cached && service.testCharacteristic(configuredName)
      ? service.getCharacteristic(configuredName).value : null;
    const rename = previousName === `${this.context.name} Smart` || previousName === 'CO₂ Ventilation';
    service.displayName = name;
    this.nameService(service, name);
    if (rename) {
      service.getCharacteristic(configuredName).updateValue(name);
    }
    const control = service.getCharacteristic(this.platform.Characteristic.On);
    control
      .onGet(() => auto.isOn())
      .onSet(value => auto.setOn(Boolean(value), `turned ${value ? 'on' : 'off'} in HomeKit`));
    control.updateValue(auto.isOn());
    auto.onChange(on => control.updateValue(on));
    if (!cached || rename) {
      this.platform.api.updatePlatformAccessories([this.accessory]);
    }
  }

  // Speed switches from an earlier version (now the slider)
  private removeSpeedSwitches(): void {
    const old = this.accessory.services.filter(s => s.subtype?.startsWith('speed-'));
    old.forEach(s => this.accessory.removeService(s));
    if (old.length) {
      this.platform.api.updatePlatformAccessories([this.accessory]);
    }
  }
}
