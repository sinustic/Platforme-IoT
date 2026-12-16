import { Injectable } from '@nestjs/common';
import {
  ChirpstackClient,
  type CsActivation,
  type CsDevice,
  type CsDeviceInput,
  type CsDownlinkInput,
  type CsDeviceProfile,
  type CsFuotaInput,
  type CsFuotaState,
  type CsGateway,
  type CsGatewayInput,
  type CsTrafficPoint,
} from './chirpstack-client.js';

export type NetworkDeviceProfile = CsDeviceProfile;
export type NetworkDevice = CsDevice;
export type NetworkDeviceInput = CsDeviceInput;
export type NetworkDownlinkInput = CsDownlinkInput;
export type NetworkActivation = CsActivation;
export type NetworkGateway = CsGateway;
export type NetworkFuotaInput = CsFuotaInput;
export type NetworkFuotaState = CsFuotaState;
export type NetworkGatewayInput = CsGatewayInput;
export type NetworkTrafficPoint = CsTrafficPoint;

/**
 * Ce que SinusIoT demande à un serveur réseau LoRaWAN. ChirpStack en est la
 * première implémentation ; les tests en injectent une autre.
 */
export interface NetworkDriver {
  countTenants(): Promise<number>;
  createTenant(name: string, description: string): Promise<string>;
  tenantExists(id: string): Promise<boolean>;
  createApplication(
    tenantId: string,
    name: string,
    description: string,
  ): Promise<string>;
  applicationExists(id: string): Promise<boolean>;
  listDeviceProfiles(tenantId?: string): Promise<NetworkDeviceProfile[]>;
  createDevice(d: NetworkDeviceInput): Promise<void>;
  updateDevice(d: NetworkDeviceInput): Promise<void>;
  deleteDevice(devEui: string): Promise<boolean>;
  getDevice(devEui: string): Promise<NetworkDevice | null>;
  setDeviceKey(devEui: string, appKey: string): Promise<void>;
  getActivation(devEui: string): Promise<NetworkActivation | null>;
  listDevices(applicationId: string): Promise<NetworkDevice[]>;
  /** Met un ordre dans la file de l'objet ; renvoie l'identifiant de l'élément. */
  enqueueDownlink(d: NetworkDownlinkInput): Promise<string>;
  /** Vide la file de l'objet. */
  flushDownlinks(devEui: string): Promise<void>;
  deviceProfileFuota(
    id: string,
  ): Promise<{ region: string; supportsFuota: boolean } | null>;
  createFuota(f: NetworkFuotaInput): Promise<string>;
  startFuota(id: string): Promise<void>;
  deleteFuota(id: string): Promise<boolean>;
  getFuota(id: string): Promise<NetworkFuotaState | null>;
  listGateways(): Promise<NetworkGateway[]>;
  createGatewayTenant(name: string): Promise<string>;
  createGateway(g: NetworkGatewayInput): Promise<void>;
  updateGateway(g: NetworkGatewayInput): Promise<void>;
  deleteGateway(id: string): Promise<boolean>;
  gatewayTraffic(
    gatewayId: string,
    from: Date,
    to: Date,
    bucket: 'hour' | 'day',
  ): Promise<NetworkTrafficPoint[]>;
  close(): void;
}

/** Ouvre une connexion à un serveur réseau. */
@Injectable()
export class NetworkDrivers {
  open(apiUrl: string, apiToken: string): NetworkDriver {
    return new ChirpstackClient(apiUrl, apiToken);
  }
}
