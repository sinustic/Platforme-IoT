import { Injectable } from '@nestjs/common';
import {
  ChirpstackClient,
  type CsDeviceProfile,
  type CsGateway,
  type CsTrafficPoint,
} from './chirpstack-client.js';

export type NetworkDeviceProfile = CsDeviceProfile;
export type NetworkGateway = CsGateway;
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
  listGateways(): Promise<NetworkGateway[]>;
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
