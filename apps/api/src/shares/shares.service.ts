import { randomBytes } from 'node:crypto';
import {
  BadRequestException,
  GoneException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { DashboardShare, Prisma } from '../generated/prisma/client.js';
import {
  fromStoredValue,
  type StoredValue,
} from '../measurements/measurement-values.js';
import type { SeriesQuery } from '../measurements/measurements.query.js';
import { MeasurementsService } from '../measurements/measurements.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateShareDto, UpdateShareDto } from './share.dto.js';

/** Période maximale d'une courbe sur un tableau partagé. */
export const SHARED_SERIES_MAX_DAYS = 90;
/** Dernières valeurs : on ne remonte pas au-delà. */
const LATEST_WINDOW = '30 days';

/** Jeton du lien : 192 bits aléatoires, 32 caractères base64url. */
export function newShareToken(): string {
  return randomBytes(24).toString('base64url');
}

/** Jeton de forme valide (évite une requête pour une adresse fantaisiste). */
export function isShareToken(token: string): boolean {
  return /^[A-Za-z0-9_-]{32}$/.test(token);
}

const ADMIN_FIELDS = {
  id: true,
  tenantId: true,
  title: true,
  description: true,
  token: true,
  deviceIds: true,
  measurements: true,
  showAlerts: true,
  expiresAt: true,
  viewCount: true,
  lastViewedAt: true,
  createdAt: true,
  updatedAt: true,
  createdBy: { select: { id: true, name: true } },
} satisfies Prisma.DashboardShareSelect;

/**
 * Tableaux de bord partagés en lecture seule : un administrateur choisit des
 * objets et des grandeurs, SinusIoT délivre un lien que l'on ouvre sans
 * compte. Le lien ne donne que des lectures, sur ces seuls objets.
 */
@Injectable()
export class SharesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly measurements: MeasurementsService,
  ) {}

  // --- Gestion (administrateurs de l'espace) ---

  list(tenantId: string) {
    return this.prisma.dashboardShare.findMany({
      where: { tenantId },
      select: ADMIN_FIELDS,
      orderBy: { createdAt: 'desc' },
    });
  }

  async get(id: string) {
    const share = await this.prisma.dashboardShare.findUnique({
      where: { id },
      select: ADMIN_FIELDS,
    });
    if (!share) throw new NotFoundException('partage introuvable');
    return share;
  }

  private async assertDevices(tenantId: string, ids?: string[]) {
    if (!ids) return;
    const found = await this.prisma.device.findMany({
      where: { id: { in: ids }, tenantId },
      select: { id: true },
    });
    if (found.length !== ids.length)
      throw new BadRequestException('objets inconnus dans cet espace');
  }

  private static expiry(value?: string | null) {
    if (value === undefined) return undefined;
    if (value === null) return null;
    const date = new Date(value);
    if (date.getTime() <= Date.now())
      throw new BadRequestException('la date de fin doit être dans le futur');
    return date;
  }

  async create(tenantId: string, userId: string, dto: CreateShareDto) {
    await this.assertDevices(tenantId, dto.deviceIds);
    return this.prisma.dashboardShare.create({
      data: {
        tenantId,
        createdById: userId,
        title: dto.title.trim(),
        description: dto.description?.trim() || null,
        token: newShareToken(),
        deviceIds: dto.deviceIds,
        measurements: dto.measurements ?? [],
        showAlerts: dto.showAlerts ?? true,
        expiresAt: SharesService.expiry(dto.expiresAt),
      },
      select: ADMIN_FIELDS,
    });
  }

  async update(share: { id: string; tenantId: string }, dto: UpdateShareDto) {
    await this.assertDevices(share.tenantId, dto.deviceIds);
    return this.prisma.dashboardShare.update({
      where: { id: share.id },
      data: {
        title: dto.title?.trim(),
        description:
          dto.description === undefined
            ? undefined
            : dto.description?.trim() || null,
        deviceIds: dto.deviceIds,
        measurements: dto.measurements,
        showAlerts: dto.showAlerts,
        expiresAt: SharesService.expiry(dto.expiresAt),
      },
      select: ADMIN_FIELDS,
    });
  }

  /** Nouveau lien : l'ancien cesse aussitôt de fonctionner. */
  rotateToken(id: string) {
    return this.prisma.dashboardShare.update({
      where: { id },
      data: { token: newShareToken(), viewCount: 0, lastViewedAt: null },
      select: ADMIN_FIELDS,
    });
  }

  // --- Lecture publique (par le jeton) ---

  /** Partage valide pour ce jeton : 404 s'il n'existe pas, 410 s'il a expiré. */
  async byToken(token: string) {
    const share = isShareToken(token)
      ? await this.prisma.dashboardShare.findUnique({
          where: { token },
          include: { tenant: { select: { name: true } } },
        })
      : null;
    if (!share) throw new NotFoundException('tableau de bord introuvable');
    if (share.expiresAt && share.expiresAt.getTime() <= Date.now())
      throw new GoneException('ce lien de partage a expiré');
    return share;
  }

  /** Objets partagés encore présents dans l'espace, dans l'ordre choisi. */
  private async sharedDevices(share: DashboardShare) {
    const devices = await this.prisma.device.findMany({
      where: { id: { in: share.deviceIds }, tenantId: share.tenantId },
      select: {
        id: true,
        name: true,
        enabled: true,
        latitude: true,
        longitude: true,
        lastSeenAt: true,
      },
    });
    const order = new Map(share.deviceIds.map((id, i) => [id, i]));
    return devices.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
  }

  private allows(share: DashboardShare, name: string) {
    return !share.measurements.length || share.measurements.includes(name);
  }

  /** Contenu du tableau de bord : objets, dernières valeurs, alertes en cours. */
  async dashboard(token: string) {
    const share = await this.byToken(token);
    const devices = await this.sharedDevices(share);
    const ids = devices.map((d) => d.id);

    const [latest, alerts] = await Promise.all([
      ids.length
        ? this.prisma.$queryRaw<
            Array<StoredValue & { deviceId: string; name: string; time: Date }>
          >`
            SELECT DISTINCT ON (device_id, name)
              device_id AS "deviceId", name, time,
              value_num AS "valueNum", value_text AS "valueText", value_bool AS "valueBool"
            FROM measurements
            WHERE device_id = ANY(${ids}::uuid[])
              AND time > now() - ${LATEST_WINDOW}::interval
            ORDER BY device_id, name, time DESC
          `
        : [],
      !share.showAlerts
        ? null
        : !ids.length
          ? []
          : this.prisma.alert.findMany({
              where: {
                deviceId: { in: ids },
                status: { in: ['OPEN', 'ACKNOWLEDGED'] },
              },
              orderBy: { openedAt: 'desc' },
              take: 100,
              select: {
                id: true,
                deviceId: true,
                severity: true,
                status: true,
                message: true,
                value: true,
                openedAt: true,
              },
            }),
    ]);

    const values = new Map<
      string,
      Record<string, { value: unknown; time: Date }>
    >();
    for (const row of latest) {
      if (!this.allows(share, row.name)) continue;
      const byName = values.get(row.deviceId) ?? {};
      byName[row.name] = { value: fromStoredValue(row), time: row.time };
      values.set(row.deviceId, byName);
    }

    // Compteur de consultations, sans retarder la réponse.
    void this.prisma.dashboardShare
      .update({
        where: { id: share.id },
        data: { viewCount: { increment: 1 }, lastViewedAt: new Date() },
      })
      .catch(() => undefined);

    return {
      title: share.title,
      description: share.description,
      producer: share.tenant.name,
      expiresAt: share.expiresAt,
      generatedAt: new Date(),
      measurements: share.measurements,
      showAlerts: share.showAlerts,
      devices: devices.map((d) => ({ ...d, latest: values.get(d.id) ?? {} })),
      /** null : alertes non partagées. */
      alerts:
        alerts?.map((a) => ({
          ...a,
          deviceName: devices.find((d) => d.id === a.deviceId)!.name,
        })) ?? null,
    };
  }

  /** Courbe d'une grandeur d'un objet partagé, sur 90 jours au plus. */
  async series(token: string, deviceId: string, query: SeriesQuery) {
    const share = await this.byToken(token);
    const shared =
      share.deviceIds.includes(deviceId) &&
      (await this.prisma.device.count({
        where: { id: deviceId, tenantId: share.tenantId },
      }));
    if (!shared) throw new NotFoundException('objet introuvable');
    if (!this.allows(share, query.name))
      throw new NotFoundException('grandeur non partagée');
    const to = query.to ? new Date(query.to) : new Date();
    const span = to.getTime() - new Date(query.from).getTime();
    if (span > SHARED_SERIES_MAX_DAYS * 86_400_000)
      throw new BadRequestException(
        `période limitée à ${SHARED_SERIES_MAX_DAYS} jours`,
      );
    return this.measurements.series(deviceId, query);
  }
}
