import { Service } from 'homebridge';

import { CarrierInfinityHomebridgePlatform } from './platform';

import { FilterService } from './characteristics_filter';
import {
  convertSystemTemp2CharTemp,
} from './helpers';
import { safeSetProps } from './characteristics_base';
import { ThermostatRHService, HumidifierService, HumidifierOnlyService } from './characteristics_humidity';
import { FanService } from './characteristics_fan';
import { ACService } from './characteristics_ac';
import { BaseAccessory } from './accessory_base';

// Identity of the humidifier-only service. Its slider range and mode list
// differ from the combined humidifier/dehumidifier's, and the Home app keeps
// the ones it first saw for a control, so it is a separate control (see
// replaceService). Change it whenever the humidifier-only slider's range
// changes.
export const HUMIDIFIER_ONLY_SUBTYPE = 'humidifier-v2';

export class ThermostatAccessory extends BaseAccessory {
  private service: Service;
  private fan_service?: Service;

  protected ID(context: Record<string, string>): string {
    return `${context.serialNumber}:${Number(context.zone)-1}`;
  }

  constructor(
    platform: CarrierInfinityHomebridgePlatform,
    context: Record<string, string>,
  ) {
    super(platform, context);
    // Create services
    this.accessory.getService(this.platform.Service.AccessoryInformation)!
      .setCharacteristic(this.platform.Characteristic.SerialNumber, this.accessory.context.serialNumber);

    this.service = this.accessory.getService(
      this.platform.Service.Thermostat) || this.accessory.addService(this.platform.Service.Thermostat,
    );

    // Create accessory api bridge
    this.system.status.fetch().then();
    this.system.config.fetch().then(async () => {
      this.service.setCharacteristic(this.platform.Characteristic.Name, await this.system.config.getZoneName(this.accessory.context.zone));
      const temp_bounds = await this.system.config.getTempBounds();
      const bound_props = {
        minValue: Number(convertSystemTemp2CharTemp(temp_bounds[0], 'F')),
        maxValue: Number(convertSystemTemp2CharTemp(temp_bounds[1], 'F')),
      };
      safeSetProps(this.service.getCharacteristic(this.platform.Characteristic.TargetTemperature), bound_props);
      safeSetProps(this.service.getCharacteristic(this.platform.Characteristic.CoolingThresholdTemperature), bound_props);
      safeSetProps(this.service.getCharacteristic(this.platform.Characteristic.HeatingThresholdTemperature), bound_props);
      // setting name explicitly is needed to not lose the word 'thermostat'
      this.service.setCharacteristic(this.platform.Characteristic.Name, this.accessory.displayName);
    });
    this.system.profile.fetch().then(async () => {
      this.accessory.getService(this.platform.Service.AccessoryInformation)!
        .setCharacteristic(this.platform.Characteristic.Manufacturer, `${await this.system.profile.getBrand()} Home`)
        .setCharacteristic(this.platform.Characteristic.Model, await this.system.profile.getModel());
    });

    // Create handlers
    new ACService(
      this.platform,
      this.accessory.context,
    ).wrap(this.service);

    // Fan Control
    this.fan_service = this.accessory.getService(this.platform.Service.Fanv2);
    if (this.platform.config['showFanControl']) {
      this.setupFanService();
    } else if (this.fan_service) {
      this.accessory.removeService(this.fan_service);
    }

    // Filter Control
    new FilterService(
      this.platform,
      this.accessory.context,
    ).wrap(this.service);

    // Humidity Sensor (on thermostat service)
    new ThermostatRHService(
      this.platform,
      this.accessory.context,
    ).wrap(this.service);

    // Humidifier/Dehumidifier Control
    if (this.platform.config['showHumidifierDehumidifier']) {
      this.setupHumidifierService();
    } else {
      const type = this.platform.Service.HumidifierDehumidifier;
      this.accessory.services.filter(s => s.UUID === type.UUID).forEach(s => this.accessory.removeService(s));
    }
  }

  setupFanService(): void {
    this.fan_service = this.fan_service || this.accessory.addService(this.platform.Service.Fanv2);

    this.system.config.fetch().then(async () => {
      this.fan_service?.setCharacteristic(
        this.platform.Characteristic.Name,
        await this.system.config.getZoneName(this.accessory.context.zone) + ' Fan',
      );
    });

    new FanService(
      this.platform,
      this.accessory.context,
    ).wrap(this.fan_service);
  }

  setupHumidifierService(): void {
    const humidifierOnly = this.platform.config['humidifierOnly'] === true;
    const suffix = humidifierOnly ? 'Humidifier' : 'Humidity';
    // Switching mode replaces the service cached for the other mode.
    const service = this.replaceService(
      this.platform.Service.HumidifierDehumidifier,
      suffix,
      humidifierOnly ? HUMIDIFIER_ONLY_SUBTYPE : '',
    );

    this.system.config.fetch().then(async () => {
      this.nameService(service, `${await this.system.config.getZoneName(this.accessory.context.zone)} ${suffix}`);
    });

    if (humidifierOnly) {
      new HumidifierOnlyService(this.platform, this.accessory.context).wrap(service);
    } else {
      new HumidifierService(this.platform, this.accessory.context).wrap(service);
    }
  }
}
