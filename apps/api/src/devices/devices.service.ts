import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { CreateDeviceDto, UpdateDeviceDto } from './device.dto.js';

/** Met l'identifiant au format que le connecteur produit (DevEUI en minuscules). */
export function normalizeExternalId(source: string, externalId: string): string {
  if (source === 'chirpstack') {
    const devEui = externalId.toLowerCase();
    if (!/^[0-9a-f]{16}$/.test(devEui)) {
      throw new BadRequestException('DevEUI attendu : 16 caractères hexadécimaux');
    }
    return devEui;
  }
  return externalId;
}

@Injectable()
export class DevicesService {
  constructor(private readonly prisma: PrismaService) {}

  async create(tenantId: string, dto: CreateDeviceDto) {
    const tenant = await this.prisma.tenant.findUnique({ where: { id: tenantId } });
    if (!tenant) throw new NotFoundException('locataire introuvable');

    const externalId = normalizeExternalId(dto.source, dto.externalId);
    const existing = await this.prisma.device.findUnique({
      where: { source_externalId: { source: dto.source, externalId } },
    });
    if (existing) {
      throw new ConflictException(`l'objet ${dto.source}/${externalId} est déjà enregistré`);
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
    return this.prisma.unknownDevice.findMany({ orderBy: { lastSeenAt: 'desc' } });
  }
}
