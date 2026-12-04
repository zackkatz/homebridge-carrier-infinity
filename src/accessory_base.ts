import { Logger, PlatformAccessory, Service, WithUUID } from 'homebridge';
import { PrefixLogger } from './helper_logging';
import { SystemModelGraphQL } from './api/models_graphql';
import { CarrierInfinityHomebridgePlatform } from './platform';
import { PLATFORM_NAME, PLUGIN_NAME } from './settings';

export abstract class BaseAccessory {
  public readonly accessory: PlatformAccessory;
  protected readonly system: SystemModelGraphQL = this.platform.systems[this.context.serialNumber];
  protected readonly log: Logger = new PrefixLogger(this.system.log, this.context.name);

  constructor(
    protected readonly platform: CarrierInfinityHomebridgePlatform,
    protected readonly context: Record<string, string>,
  ) {
    const uuid = this.platform.api.hap.uuid.generate(this.ID(context));
    let accessory = this.platform.restored_accessories[uuid];
    if (!accessory) {
      this.log.info('Added');
      accessory = new this.platform.api.platformAccessory(context.name, uuid);
      accessory.context = context;
      this.platform.api.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory]);
    } else {
      this.log.info('Loaded');
      accessory.context = context;
      this.platform.api.updatePlatformAccessories([accessory]);
    }
    this.accessory = accessory;
    this.platform.accessories[uuid] = this;
  }

  protected abstract ID(context: Record<string, string>): string;

  protected useService(type: WithUUID<typeof Service>, name: string, sub_type: string): Service {
    // Find existing cached service
    let service: Service | undefined;
    if (sub_type) {
      service = this.accessory.getServiceById(type, sub_type);
    } else {
      service = this.accessory.getService(type);
    }
    // Or create a new instance
    return service || this.accessory.addService(type, name, sub_type);
  }

  // The one service of this type, under the identity `sub_type` ('' is the
  // plain service with no subtype). The Home app remembers a control's slider
  // range and mode list by its HomeKit ID and keeps them when the plugin
  // changes them. HAP builds that ID from the service type and
  // subtype, so a new subtype is a new control that Home reads fresh.
  // Services of this type cached under any other subtype are removed, which
  // removes their old tiles.
  protected replaceService(type: WithUUID<typeof Service>, name: string, sub_type: string): Service {
    const cached = this.accessory.services.filter(s => s.UUID === type.UUID);
    const stale = cached.filter(s => (s.subtype || '') !== sub_type);
    stale.forEach(s => this.accessory.removeService(s));
    const current = cached.find(s => (s.subtype || '') === sub_type);
    // Typed loosely: the service classes take (name, subtype), which the
    // base Service type addService is declared with does not describe.
    const add = this.accessory.addService.bind(this.accessory) as
      (type: unknown, name: string, sub_type?: string) => Service;
    const service = current || add(type, name, sub_type || undefined);
    if (stale.length || !current) {
      this.platform.api.updatePlatformAccessories([this.accessory]);
    }
    return service;
  }

  // Names a service. Configured Name is what the Home app shows; these
  // services list it only as optional, so it is declared first to avoid HAP's
  // startup warning. It is set only while empty: the Home app follows changes
  // to it, so setting it on every start would undo a rename made there.
  protected nameService(service: Service, name: string): void {
    service.setCharacteristic(this.platform.Characteristic.Name, name);
    const configuredName = this.platform.Characteristic.ConfiguredName;
    if (!service.testCharacteristic(configuredName)) {
      service.addOptionalCharacteristic(configuredName);
    }
    if (!service.getCharacteristic(configuredName).value) {
      service.setCharacteristic(configuredName, name);
    }
  }
}
