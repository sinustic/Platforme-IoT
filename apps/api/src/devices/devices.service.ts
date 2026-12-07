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
import { CreateDeviceDto, UpdateDeviceDto } from './device.dto.js';
import { summarizeSignal } from './signal.js';

/** Fenêtre de recherche des dernières valeurs : au-delà, l'objet est considéré muet. */
const OVERVIEW_WINDOW = '30 days';

/** Met l'identifiant au format que le connecteur produit (DevEUI en minuscules). */
export function normalizeExternalId(
  source: string,
  externalId: string,
): string {
  if (source === 'chirpstack') {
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
  constructor(private readonly prisma: PrismaService) {}

  async create(tenantId: string, dto: CreateDeviceDto) {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
    });
    if (!tenant) throw new NotFoundException('locataire introuvable');

    const externalId = normalizeExternalId(dto.source, dto.externalId);
    const existing = await this.prisma.device.findUnique({
      where: { source_externalId: { source: dto.source, externalId } },
    });
    if (existing) {
      throw new ConflictException(
        `l'objet ${dto.source}/${externalId} est déjà enregistré`,
      );
    }

    const device = await this.prisma.device.create({
      data: { ...dto, externalId, tenantId },
    });
    // L'objet n'est plus inconnu : on efface sa trace d'attente.
    await this.prisma.unknownDevice.deleteMany({
      where: { source: dto.source, externalId },
    });
    return device;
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
    await this.get(id);
    return this.prisma.device.update({ where: { id }, data: dto });
  }

  async remove(id: string) {
    await this.get(id);
    await this.prisma.device.delete({ where: { id } });
  }

  listUnknown() {
    return this.prisma.unknownDevice.findMany({
      orderBy: { lastSeenAt: 'desc' },
    });
  }
}
