import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import type { Device } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { NetworkDevice, NetworkDriver } from './network-driver.js';
import {
  BadGatewayError,
  NetworkServersService,
} from './network-servers.service.js';

/** Paramètres LoRaWAN d'un objet à créer dans le serveur réseau. */
export interface LorawanInput {
  deviceProfileId: string;
  appKey: string;
  joinEui?: string | null;
}

/**
 * Objets LoRaWAN gérés depuis SinusIoT : création, modification et suppression
 * dans le serveur réseau de leur espace, en même temps que dans SinusIoT ;
 * rapprochement des deux côtés et import des objets déjà présents.
 */
@Injectable()
export class LorawanDevicesService {
  private readonly logger = new Logger('Objets LoRaWAN');

  constructor(
    private readonly prisma: PrismaService,
    private readonly servers: NetworkServersService,
  ) {}

  /** Raccordement de l'espace et connexion à son serveur, ou null. */
  async context(tenantId: string) {
    const link = await this.prisma.networkLink.findUnique({
      where: { tenantId },
      include: { networkServer: true },
    });
    if (!link) return null;
    return { link, driver: this.servers.driverFor(link.networkServer) };
  }

  private async required(tenantId: string) {
    const ctx = await this.context(tenantId);
    if (!ctx)
      throw new ConflictException(
        'espace non raccordé au réseau LoRaWAN : l’opérateur de la plateforme doit le raccorder',
      );
    return ctx;
  }

  private async remote<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      throw new BadGatewayError((e as Error).message);
    }
  }

  /** Le profil doit être global ou propre au locataire ChirpStack de l'espace. */
  private async assertProfile(
    ctx: { link: { externalTenantId: string }; driver: NetworkDriver },
    profileId: string,
  ) {
    const profiles = await this.remote(() =>
      ctx.driver.listDeviceProfiles(ctx.link.externalTenantId),
    );
    if (!profiles.some((p) => p.id === profileId))
      throw new BadRequestException(
        'profil d’objet inconnu ou non disponible pour cet espace',
      );
  }

  /**
   * Crée l'objet dans le serveur réseau (objet puis clé), puis appelle
   * `persist` pour l'enregistrer dans SinusIoT. Si une étape échoue, ce qui a
   * été créé dans le serveur réseau est retiré.
   */
  async provision<T>(
    tenantId: string,
    device: { devEui: string; name: string; enabled?: boolean },
    lorawan: LorawanInput,
    persist: () => Promise<T>,
  ): Promise<T> {
    const ctx = await this.required(tenantId);
    const { link, driver } = ctx;
    await this.assertProfile(ctx, lorawan.deviceProfileId);
    const existing = await this.remote(() => driver.getDevice(device.devEui));
    if (existing)
      throw new ConflictException(
        `le DevEUI ${device.devEui} existe déjà dans le serveur réseau : importez-le plutôt (rapprochement)`,
      );
    await this.remote(() =>
      driver.createDevice({
        devEui: device.devEui,
        name: device.name,
        applicationId: link.externalApplicationId,
        deviceProfileId: lorawan.deviceProfileId,
        joinEui: lorawan.joinEui,
        disabled: device.enabled === false,
        description: 'Créé par SinusIoT',
      }),
    );
    try {
      await this.remote(() =>
        driver.setDeviceKey(device.devEui, lorawan.appKey),
      );
      return await persist();
    } catch (e) {
      await driver
        .deleteDevice(device.devEui)
        .catch((err: Error) =>
          this.logger.error(
            `objet ${device.devEui} à retirer à la main du serveur réseau : ${err.message}`,
          ),
        );
      throw e;
    }
  }

  /** Reporte le nom, l'activation, le profil ou le JoinEUI dans le serveur réseau. */
  async push(device: Device, profileChanged = false) {
    if (!device.networkManaged || !device.networkProfileId) return;
    const ctx = await this.required(device.tenantId);
    const { link, driver } = ctx;
    if (profileChanged) await this.assertProfile(ctx, device.networkProfileId);
    await this.remote(() =>
      driver.updateDevice({
        devEui: device.externalId,
        name: device.name,
        applicationId: link.externalApplicationId,
        deviceProfileId: device.networkProfileId!,
        joinEui: device.joinEui,
        disabled: !device.enabled,
        description: 'Créé par SinusIoT',
      }),
    );
  }

  /** Retire l'objet du serveur réseau avant sa suppression dans SinusIoT. */
  async unprovision(device: Device) {
    if (!device.networkManaged) return;
    const ctx = await this.context(device.tenantId);
    // Espace détaché : l'objet reste dans le serveur réseau, comme le reste.
    if (!ctx) return;
    await this.remote(() => ctx.driver.deleteDevice(device.externalId));
  }

  async setKey(device: Device, appKey: string) {
    if (!device.networkManaged)
      throw new ConflictException(
        'objet non géré par SinusIoT dans le serveur réseau',
      );
    const { driver } = await this.required(device.tenantId);
    await this.remote(() => driver.setDeviceKey(device.externalId, appKey));
  }

  /** État de l'objet dans le serveur réseau : présent, application, session. */
  async status(device: Device) {
    const ctx = await this.context(device.tenantId);
    if (!ctx) return { linked: false as const };
    const remote = await this.remote(() =>
      ctx.driver.getDevice(device.externalId),
    );
    const activation = remote
      ? await this.remote(() => ctx.driver.getActivation(device.externalId))
      : null;
    return {
      linked: true as const,
      networkServer: {
        id: ctx.link.networkServerId,
        name: ctx.link.networkServer.name,
      },
      managed: device.networkManaged,
      present: remote !== null,
      inSpaceApplication:
        remote?.applicationId === ctx.link.externalApplicationId,
      deviceProfileId: remote?.deviceProfileId ?? device.networkProfileId,
      joinEui: remote?.joinEui ?? device.joinEui,
      disabled: remote?.disabled ?? null,
      lastSeenAt: remote?.lastSeenAt ?? null,
      activation,
    };
  }

  // --- Rapprochement ---

  /**
   * Compare l'application ChirpStack de l'espace et les objets LoRaWAN de
   * l'espace dans SinusIoT. Ne modifie rien.
   */
  async reconcile(tenantId: string) {
    const { link, driver } = await this.required(tenantId);
    const remote = await this.remote(() =>
      driver.listDevices(link.externalApplicationId),
    );
    const local = await this.prisma.device.findMany({
      where: { tenantId, source: 'chirpstack' },
      orderBy: { name: 'asc' },
    });
    const remoteByEui = new Map(remote.map((d) => [d.devEui, d]));
    const localEuis = new Set(local.map((d) => d.externalId));
    // Un DevEUI déjà déclaré dans un autre espace ne peut pas être importé ici.
    const elsewhere = new Set(
      (
        await this.prisma.device.findMany({
          where: {
            source: 'chirpstack',
            externalId: { in: remote.map((d) => d.devEui) },
            tenantId: { not: tenantId },
          },
          select: { externalId: true },
        })
      ).map((d) => d.externalId),
    );

    const onlyInNetwork = remote
      .filter((d) => !localEuis.has(d.devEui))
      .map((d) => ({
        devEui: d.devEui,
        name: d.name,
        deviceProfileId: d.deviceProfileId,
        deviceProfileName: d.deviceProfileName ?? null,
        lastSeenAt: d.lastSeenAt,
        importable: !elsewhere.has(d.devEui),
      }));
    const onlyInPlatform = local
      .filter((d) => !remoteByEui.has(d.externalId))
      .map((d) => ({
        id: d.id,
        devEui: d.externalId,
        name: d.name,
        managed: d.networkManaged,
      }));
    const driftCount = onlyInNetwork.length + onlyInPlatform.length;
    await this.prisma.networkLink.update({
      where: { tenantId },
      data: { driftCount, reconciledAt: new Date() },
    });
    return {
      networkServer: link.networkServer.name,
      inBoth: local.length - onlyInPlatform.length,
      onlyInNetwork,
      onlyInPlatform,
      driftCount,
    };
  }

  /**
   * Importe dans SinusIoT des objets présents seulement dans l'application de
   * l'espace. Les clés restent dans le serveur réseau.
   */
  async import(
    tenantId: string,
    devEuis: string[],
    maxDevices: () => Promise<void>,
  ) {
    const { link, driver } = await this.required(tenantId);
    const remote = await this.remote(() =>
      driver.listDevices(link.externalApplicationId),
    );
    const byEui = new Map<string, NetworkDevice>(
      remote.map((d) => [d.devEui, d]),
    );
    const imported: string[] = [];
    const skipped: { devEui: string; reason: string }[] = [];
    for (const raw of devEuis) {
      const devEui = raw.toLowerCase();
      const d = byEui.get(devEui);
      if (!d) {
        skipped.push({ devEui, reason: 'absent de l’application de l’espace' });
        continue;
      }
      const exists = await this.prisma.device.findUnique({
        where: {
          source_externalId: { source: 'chirpstack', externalId: devEui },
        },
      });
      if (exists) {
        skipped.push({ devEui, reason: 'déjà déclaré dans SinusIoT' });
        continue;
      }
      try {
        await maxDevices();
      } catch (e) {
        skipped.push({ devEui, reason: (e as Error).message });
        continue;
      }
      await this.prisma.device.create({
        data: {
          tenantId,
          name: d.name || devEui,
          source: 'chirpstack',
          externalId: devEui,
          networkManaged: true,
          networkProfileId: d.deviceProfileId,
        },
      });
      await this.prisma.unknownDevice.deleteMany({
        where: { source: 'chirpstack', externalId: devEui },
      });
      imported.push(devEui);
    }
    return { imported, skipped };
  }

  /**
   * Rapprochement de tous les espaces raccordés, toutes les heures. Il ne fait
   * que lire et compter les écarts : deux instances qui le lancent ensemble
   * écrivent le même résultat.
   */
  @Cron(CronExpression.EVERY_HOUR)
  async reconcileAll() {
    const links = await this.prisma.networkLink.findMany({
      select: { tenantId: true },
    });
    for (const { tenantId } of links) {
      await this.reconcile(tenantId).catch((e: Error) =>
        this.logger.warn(`rapprochement de ${tenantId} : ${e.message}`),
      );
    }
  }
}
