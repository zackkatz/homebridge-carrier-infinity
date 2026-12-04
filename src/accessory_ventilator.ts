import { CharacteristicValue, Service } from 'homebridge';
import { CarrierInfinityHomebridgePlatform } from './platform';
import { AccessoryInformation, safeSetProps } from './characteristics_base';
import { BaseAccessory } from './accessory_base';
import { VentilatorService, sliderStep, ventilatorSpeeds } from './characteristics_ventilator';
import { VentilatorAuto } from './accessory_ventilator_auto';

export class VentilatorAccessory extends BaseAccessory {

  protected ID(context: Record<string, string>): string {
    return `VENTILATOR:${context.serialNumber}`;
  }

  constructor(
    platform: CarrierInfinityHomebridgePlatform,
    context: Record<string, string>,
    auto?: VentilatorAuto,
  ) {
    super(platform, context);

    const service = this.accessory.getService(this.platform.Service.Fanv2) ||
      this.accessory.addService(this.platform.Service.Fanv2, context.name);
    service.setCharacteristic(this.platform.Characteristic.Name, context.name);
    this.removeSpeedSwitches();
    new VentilatorService(this.platform, this.accessory.context).wrap(service);
    this.setupAuto(service, auto);

    // Snap the slider to the system's speeds (20% steps for six speeds)
    ventilatorSpeeds(this.system, context.ventilatorSpeeds).then(speeds => {
      safeSetProps(
        service.getCharacteristic(this.platform.Characteristic.RotationSpeed),
        { minValue: 0, maxValue: 100, minStep: sliderStep(speeds) },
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

  // The fan's own Auto mode runs the Airthings CO2 automation. Without one
  // configured, a cached Auto toggle is removed.
  private setupAuto(service: Service, auto?: VentilatorAuto): void {
    const C = this.platform.Characteristic;
    if (!auto) {
      if (service.testCharacteristic(C.TargetFanState)) {
        service.removeCharacteristic(service.getCharacteristic(C.TargetFanState));
      }
      return;
    }
    const state = (on: boolean) => on ? C.TargetFanState.AUTO : C.TargetFanState.MANUAL;
    const target = service.getCharacteristic(C.TargetFanState);
    target
      .onGet(() => state(auto.isOn()))
      .onSet((value: CharacteristicValue) => {
        const on = value === C.TargetFanState.AUTO;
        auto.setOn(on, `turned ${on ? 'on' : 'off'} in HomeKit`);
      });
    auto.onChange(on => target.updateValue(state(on)));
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
