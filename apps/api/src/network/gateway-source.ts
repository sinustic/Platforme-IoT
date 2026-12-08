import { Injectable } from '@nestjs/common';
import { NetworkServersService } from '../network-servers/network-servers.service.js';

/** Passerelle telle que le serveur réseau la connaît. */
export interface SourceGateway {
  id: string;
  name: string;
  description: string | null;
  latitude: number | null;
  longitude: number | null;
  lastSeenAt: Date | null;
}

/** Passerelle à créer ou modifier dans le serveur réseau. */
export interface GatewayInput {
  id: string;
  name: string;
  description?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  altitude?: number | null;
}

export interface TrafficPoint {
  time: Date;
  rx: number;
  tx: number;
}

/**
 * Source des passerelles du réseau. L'implémentation par défaut interroge
 * le serveur réseau par défaut (API gRPC de ChirpStack) ; les tests en injectent une autre.
 */
export abstract class GatewaySource {
  /** false : pas de serveur réseau configuré, la supervision est en pause. */
  abstract get enabled(): boolean;
  abstract list(): Promise<SourceGateway[]>;
  /** Trames reçues et émises par heure (ou par jour au-delà de 2 jours). */
  abstract traffic(
    gatewayId: string,
    from: Date,
    to: Date,
    bucket: 'hour' | 'day',
  ): Promise<TrafficPoint[]>;
  abstract create(g: GatewayInput): Promise<void>;
  abstract update(g: GatewayInput): Promise<void>;
  /** false : la passerelle n'existait pas dans le serveur réseau. */
  abstract remove(id: string): Promise<boolean>;
}

/**
 * Passerelles du serveur réseau par défaut (voir NetworkServersService). Sans
 * serveur, la supervision est en pause.
 */
@Injectable()
export class DefaultServerGatewaySource extends GatewaySource {
  constructor(private readonly servers: NetworkServersService) {
    super();
  }

  get enabled(): boolean {
    return this.servers.defaultDriver() !== null;
  }

  async list(): Promise<SourceGateway[]> {
    return (await this.servers.defaultDriver()?.listGateways()) ?? [];
  }

  async traffic(
    gatewayId: string,
    from: Date,
    to: Date,
    bucket: 'hour' | 'day',
  ): Promise<TrafficPoint[]> {
    return (
      (await this.servers
        .defaultDriver()
        ?.gatewayTraffic(gatewayId, from, to, bucket)) ?? []
    );
  }

  /** Créée dans le locataire des passerelles du serveur par défaut. */
  async create(g: GatewayInput): Promise<void> {
    const { driver, tenantId } = await this.servers.gatewayHome();
    await driver.createGateway({ ...g, tenantId });
  }

  async update(g: GatewayInput): Promise<void> {
    await this.required().updateGateway(g);
  }

  async remove(id: string): Promise<boolean> {
    return this.required().deleteGateway(id);
  }

  private required() {
    const driver = this.servers.defaultDriver();
    if (!driver) throw new Error('aucun serveur réseau par défaut');
    return driver;
  }
}
