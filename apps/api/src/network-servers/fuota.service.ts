import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service.js';
import { LorawanDevicesService } from './lorawan-devices.service.js';
import {
  BadGatewayError,
  NetworkServersService,
} from './network-servers.service.js';

/** Taille maximale d'un micrologiciel envoyé par radio. */
export const FUOTA_MAX_BYTES = 512 * 1024;

/**
 * Fréquence et débit du groupe multicast par défaut, d'après la région du
 * profil : ceux de la fenêtre de réception RX2 des paramètres régionaux.
 */
const MULTICAST_DEFAULTS: Record<string, { frequency: number; dr: number }> = {
  EU868: { frequency: 869_525_000, dr: 0 },
  IN865: { frequency: 866_550_000, dr: 2 },
  AS923: { frequency: 923_200_000, dr: 2 },
  US915: { frequency: 923_300_000, dr: 8 },
  AU915: { frequency: 923_300_000, dr: 8 },
  KR920: { frequency: 921_900_000, dr: 0 },
  RU864: { frequency: 869_100_000, dr: 0 },
};

export interface FuotaCreateInput {
  name: string;
  deviceProfileId: string;
  deviceIds: string[];
  multicastClass: 'C' | 'B';
  redundancyPercent: number;
  firmware: { name: string; data: Buffer };
}

export type FuotaStatus = 'DRAFT' | 'RUNNING' | 'DONE' | 'FAILED' | 'MISSING';

/**
 * Mises à jour du micrologiciel par radio (FUOTA). SinusIoT prépare la
 * campagne (fichier, objets, réglages) ; ChirpStack la déroule : groupe
 * multicast, session de fragmentation, envoi des fragments, bilan par objet.
 */
@Injectable()
export class FuotaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly lorawan: LorawanDevicesService,
    private readonly servers: NetworkServersService,
  ) {}

  private async remote<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof HttpException) throw e;
      throw new BadGatewayError((e as Error).message);
    }
  }

  async list(tenantId: string) {
    const rows = await this.prisma.fuotaCampaign.findMany({
      where: { tenantId },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return rows.map((r) => this.view(r));
  }

  private view(r: Awaited<ReturnType<typeof this.load>>) {
    const { externalId: _e, networkServerId: _n, deviceIds, ...rest } = r;
    return { ...rest, deviceCount: deviceIds.length };
  }

  private async load(id: string) {
    const c = await this.prisma.fuotaCampaign.findUnique({ where: { id } });
    if (!c) throw new NotFoundException('campagne introuvable');
    return c;
  }

  /** Locataire de la campagne, pour le contrôle d'accès. */
  async tenantOf(id: string): Promise<string> {
    return (await this.load(id)).tenantId;
  }

  /** Profils d'objets de l'espace qui activent la mise à jour par radio. */
  async profiles(tenantId: string) {
    const ctx = await this.lorawan.context(tenantId);
    if (!ctx) return [];
    const { link, driver } = ctx;
    const all = await this.remote(() =>
      driver.listDeviceProfiles(link.externalTenantId),
    );
    const checked = await Promise.all(
      all.map(async (p) => ({
        p,
        f: await this.remote(() => driver.deviceProfileFuota(p.id)),
      })),
    );
    return checked
      .filter((x) => x.f?.supportsFuota && MULTICAST_DEFAULTS[x.f.region])
      .map(({ p }) => ({
        id: p.id,
        name: p.name,
        region: p.region,
        supportsClassB: p.supportsClassB,
        supportsClassC: p.supportsClassC,
      }));
  }

  async create(tenantId: string, input: FuotaCreateInput, userId?: string) {
    const ctx = await this.lorawan.context(tenantId);
    if (!ctx)
      throw new ConflictException(
        'espace non raccordé au réseau LoRaWAN : l’opérateur de la plateforme doit le raccorder',
      );
    const { link, driver } = ctx;
    if (input.firmware.data.length === 0)
      throw new BadRequestException('micrologiciel vide');
    if (input.firmware.data.length > FUOTA_MAX_BYTES)
      throw new BadRequestException(
        `micrologiciel trop gros (${FUOTA_MAX_BYTES / 1024} Kio au plus)`,
      );

    const profiles = await this.remote(() =>
      driver.listDeviceProfiles(link.externalTenantId),
    );
    if (!profiles.some((p) => p.id === input.deviceProfileId))
      throw new BadRequestException(
        'profil d’objet inconnu ou non disponible pour cet espace',
      );
    const profile = await this.remote(() =>
      driver.deviceProfileFuota(input.deviceProfileId),
    );
    if (!profile?.supportsFuota)
      throw new BadRequestException(
        'ce profil d’objet n’active pas la mise à jour par radio (paramètres de couche application TS004 et TS005 dans le serveur réseau)',
      );
    const mc = MULTICAST_DEFAULTS[profile.region];
    if (!mc)
      throw new BadRequestException(
        `région ${profile.region} non prise en charge pour le multicast`,
      );

    const ids = [...new Set(input.deviceIds)];
    const devices = await this.prisma.device.findMany({
      where: { id: { in: ids }, tenantId },
    });
    if (devices.length !== ids.length)
      throw new BadRequestException('objet inconnu dans cet espace');
    const wrong = devices.filter(
      (d) =>
        d.source !== 'chirpstack' ||
        !d.networkManaged ||
        d.networkProfileId !== input.deviceProfileId,
    );
    if (wrong.length)
      throw new BadRequestException(
        `objets non gérés par SinusIoT ou d’un autre profil : ${wrong.map((d) => d.name).join(', ')}`,
      );

    const externalId = await this.remote(() =>
      driver.createFuota({
        name: input.name,
        applicationId: link.externalApplicationId,
        deviceProfileId: input.deviceProfileId,
        payload: input.firmware.data,
        multicastClass: input.multicastClass,
        multicastFrequency: mc.frequency,
        multicastDr: mc.dr,
        redundancyPercent: input.redundancyPercent,
        devEuis: devices.map((d) => d.externalId),
      }),
    );
    const row = await this.prisma.fuotaCampaign.create({
      data: {
        tenantId,
        networkServerId: link.networkServerId,
        externalId,
        name: input.name,
        deviceProfileId: input.deviceProfileId,
        firmwareName: input.firmware.name,
        firmwareSize: input.firmware.data.length,
        firmwareSha256: createHash('sha256')
          .update(input.firmware.data)
          .digest('hex'),
        multicastClass: input.multicastClass,
        redundancyPercent: input.redundancyPercent,
        deviceIds: devices.map((d) => d.id),
        createdById: userId ?? null,
      },
    });
    return this.view(row);
  }

  private async driverOf(c: { networkServerId: string }) {
    const server = await this.prisma.networkServer.findUnique({
      where: { id: c.networkServerId },
    });
    if (!server) throw new ConflictException('serveur réseau supprimé');
    return this.servers.driverFor(server);
  }

  async start(id: string) {
    const c = await this.load(id);
    if (c.startedAt) throw new ConflictException('campagne déjà lancée');
    const driver = await this.driverOf(c);
    await this.remote(() => driver.startFuota(c.externalId));
    const row = await this.prisma.fuotaCampaign.update({
      where: { id },
      data: { startedAt: new Date() },
    });
    return this.view(row);
  }

  /** Supprime la campagne ; si elle tourne, le serveur réseau l'arrête. */
  async remove(id: string) {
    const c = await this.load(id);
    const driver = await this.driverOf(c);
    await this.remote(() => driver.deleteFuota(c.externalId));
    await this.prisma.fuotaCampaign.delete({ where: { id } });
  }

  /** Campagne et avancement objet par objet, lus dans le serveur réseau. */
  async get(id: string) {
    const c = await this.load(id);
    const driver = await this.driverOf(c);
    const state = await this.remote(() => driver.getFuota(c.externalId));
    const devices = await this.prisma.device.findMany({
      where: { id: { in: c.deviceIds } },
      select: { id: true, name: true, externalId: true },
    });
    const byEui = new Map(devices.map((d) => [d.externalId, d]));
    const progress = (state?.devices ?? []).map((d) => {
      const steps = [
        d.mcGroupSetupAt,
        d.fragSessionSetupAt,
        d.mcSessionAt,
        d.fragStatusAt,
      ].filter(Boolean).length;
      return {
        deviceId: byEui.get(d.devEui)?.id ?? null,
        name: byEui.get(d.devEui)?.name ?? d.devEui,
        devEui: d.devEui,
        /** Étapes franchies sur 4 : groupe multicast, session de fragmentation, session multicast, bilan. */
        steps,
        completedAt: d.completedAt,
        error: d.error,
      };
    });
    let status: FuotaStatus;
    if (!state) status = 'MISSING';
    else if (!state.startedAt && !c.startedAt) status = 'DRAFT';
    else if (!state.completedAt) status = 'RUNNING';
    else
      status =
        progress.length > 0 && progress.every((p) => p.error)
          ? 'FAILED'
          : 'DONE';
    return {
      ...this.view(c),
      status,
      startedAt: state?.startedAt ?? c.startedAt,
      completedAt: state?.completedAt ?? null,
      devices: progress,
      jobs: state?.jobs ?? [],
    };
  }
}
