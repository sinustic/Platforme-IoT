import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  fromStoredValue,
  type StoredValue,
} from '../measurements/measurement-values.js';
import { LorawanDevicesService } from '../network-servers/lorawan-devices.service.js';
import { CreateDeviceDto, UpdateDeviceDto } from './device.dto.js';
import { summarizeSignal } from './signal.js';

/** Fenêtre de recherche des dernières valeurs : au-delà, l'objet est considéré muet. */
const OVERVIEW_WINDOW = '30 days';

/** Met l'identifiant au format que le connecteur produit (DevEUI en minuscules). */
export function normalizeExternalId(
  source: string,
  externalId: string,
): string {
  // Objets LoRaWAN, du ChirpStack de la plateforme ou d'un serveur tiers.
  if (source === 'chirpstack' || source === 'lns') {
    const devEui = externalId.toLowerCase();
    if (!/^[0-9a-f]{16}$/.test(devEui)) {
      throw new BadRequestException(
        'DevEUI attendu : 16 caractères hexadécimaux',
      );
    }
    return devEui;
  }
  return externalId;
}

@Injectable()
export class DevicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly lorawan: LorawanDevicesService,
  ) {}

  async create(tenantId: string, dto: CreateDeviceDto) {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
    });
    if (!tenant) throw new NotFoundException('locataire introuvable');
    await this.assertQuota(tenant);

    const { lorawan, ...fields } = dto;
    const externalId = normalizeExternalId(dto.source, dto.externalId);
    const existing = await this.prisma.device.findUnique({
      where: { source_externalId: { source: dto.source, externalId } },
    });
    if (existing) {
      throw new ConflictException(
        `l'objet ${dto.source}/${externalId} est déjà enregistré`,
      );
    }

    const save = (extra: object = {}) =>
      this.prisma.device.create({
        data: { ...fields, externalId, tenantId, ...extra },
      });
    let device;
    if (lorawan) {
      if (dto.source !== 'chirpstack')
        throw new BadRequestException(
          'paramètres LoRaWAN réservés aux objets de source chirpstack',
        );
      // Une seule saisie : l'objet et sa clé sont créés dans le serveur réseau,
      // puis dans SinusIoT ; un échec ne laisse rien d'un côté ni de l'autre.
      device = await this.lorawan.provision(
        tenantId,
        { devEui: externalId, name: dto.name },
        lorawan,
        () =>
          save({
            networkManaged: true,
            networkProfileId: lorawan.deviceProfileId,
            joinEui: lorawan.joinEui?.toLowerCase() ?? null,
          }),
      );
    } else {
      device = await save();
    }
    // L'objet n'est plus inconnu : on efface sa trace d'attente.
    await this.prisma.unknownDevice.deleteMany({
      where: { source: dto.source, externalId },
    });
    return device;
  }

  /**
   * Quotas d'objets : celui de l'espace lui-même, puis celui du parent,
   * qui couvre le parent et tous ses sous-espaces.
   */
  async assertQuota(tenant: {
    id: string;
    parentId: string | null;
    maxDevices: number | null;
  }) {
    if (tenant.maxDevices !== null) {
      const n = await this.prisma.device.count({
        where: { tenantId: tenant.id },
      });
      if (n >= tenant.maxDevices) {
        throw new ConflictException(
          `quota d'objets atteint (${tenant.maxDevices})`,
        );
      }
    }
    const ownerId = tenant.parentId ?? tenant.id;
    const owner = tenant.parentId
      ? await this.prisma.tenant.findUnique({
          where: { id: ownerId },
          select: { maxDevices: true },
        })
      : null;
    if (owner?.maxDevices != null) {
      const n = await this.prisma.device.count({
        where: {
          OR: [{ tenantId: ownerId }, { tenant: { parentId: ownerId } }],
        },
      });
      if (n >= owner.maxDevices) {
        throw new ConflictException(
          `quota d'objets de l'espace parent atteint (${owner.maxDevices})`,
        );
      }
    }
  }

  listForTenant(tenantId: string) {
    return this.prisma.device.findMany({
      where: { tenantId },
      orderBy: { name: 'asc' },
    });
  }

  /**
   * Objets d'un locataire avec leurs dernières valeurs et la qualité de
   * réception du dernier message : de quoi afficher la liste et la carte
   * en une requête.
   */
  async overview(tenantId: string) {
    const [devices, latest, uplinks] = await Promise.all([
      this.listForTenant(tenantId),
      this.prisma.$queryRaw<
        Array<StoredValue & { deviceId: string; name: string; time: Date }>
      >`
        SELECT DISTINCT ON (m.device_id, m.name)
          m.device_id AS "deviceId", m.name, m.time,
          m.value_num AS "valueNum", m.value_text AS "valueText", m.value_bool AS "valueBool"
        FROM measurements m
        JOIN devices d ON d.id = m.device_id
        WHERE d.tenant_id = ${tenantId}::uuid
          AND m.time > now() - ${OVERVIEW_WINDOW}::interval
        ORDER BY m.device_id, m.name, m.time DESC
      `,
      this.prisma.$queryRaw<
        Array<{ deviceId: string; time: Date; transport: unknown }>
      >`
        SELECT DISTINCT ON (u.device_id) u.device_id AS "deviceId", u.time, u.transport
        FROM uplinks u
        JOIN devices d ON d.id = u.device_id
        WHERE d.tenant_id = ${tenantId}::uuid
          AND u.time > now() - ${OVERVIEW_WINDOW}::interval
        ORDER BY u.device_id, u.time DESC
      `,
    ]);

    const values = new Map<
      string,
      Record<string, { value: unknown; time: Date }>
    >();
    for (const row of latest) {
      const byName = values.get(row.deviceId) ?? {};
      byName[row.name] = { value: fromStoredValue(row), time: row.time };
      values.set(row.deviceId, byName);
    }
    const signals = new Map(
      uplinks.map((u) => [u.deviceId, summarizeSignal(u.transport)]),
    );

    return devices.map((d) => ({
      ...d,
      latest: values.get(d.id) ?? {},
      signal: signals.get(d.id) ?? null,
    }));
  }

  async get(id: string) {
    const device = await this.prisma.device.findUnique({ where: { id } });
    if (!device) throw new NotFoundException('objet introuvable');
    return device;
  }

  async update(id: string, dto: UpdateDeviceDto) {
    const before = await this.get(id);
    const { lorawan, ...fields } = dto;
    if (lorawan && !before.networkManaged)
      throw new ConflictException(
        'objet non géré par SinusIoT dans le serveur réseau',
      );
    const data = {
      ...fields,
      ...(lorawan?.deviceProfileId
        ? { networkProfileId: lorawan.deviceProfileId }
        : {}),
      ...(lorawan && lorawan.joinEui !== undefined
        ? { joinEui: lorawan.joinEui?.toLowerCase() ?? null }
        : {}),
    };
    // Nom, activation, profil, JoinEUI : le serveur réseau d'abord ; s'il
    // refuse, rien ne change dans SinusIoT.
    if (
      before.networkManaged &&
      (fields.name !== undefined || fields.enabled !== undefined || lorawan)
    )
      await this.lorawan.push(
        { ...before, ...data },
        !!lorawan?.deviceProfileId &&
          lorawan.deviceProfileId !== before.networkProfileId,
      );
    return this.prisma.device.update({ where: { id }, data });
  }

  /** Supprime l'objet ; un objet géré par SinusIoT est aussi retiré du serveur réseau. */
  async remove(id: string) {
    const device = await this.get(id);
    await this.lorawan.unprovision(device);
    await this.prisma.device.delete({ where: { id } });
  }

  /** Importe des objets de l'application ChirpStack de l'espace, dans la limite des quotas. */
  async importLorawan(tenantId: string, devEuis: string[]) {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
    });
    if (!tenant) throw new NotFoundException('locataire introuvable');
    return this.lorawan.import(tenantId, devEuis, () =>
      this.assertQuota(tenant),
    );
  }

  listUnknown() {
    return this.prisma.unknownDevice.findMany({
      orderBy: { lastSeenAt: 'desc' },
    });
  }
}
