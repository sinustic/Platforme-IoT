import { NetworkServersService } from '../network-servers/network-servers.service.js';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { generateApiKey } from '../auth/api-key.util.js';
import { hashPassword } from '../auth/password.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  AddMemberDto,
  CreateSubtenantDto,
  CreateTenantDto,
  UpdateTenantDto,
} from './tenant.dto.js';

/** Champs renvoyés : jamais les réglages chiffrés du fournisseur SMS. */
export const TENANT_FIELDS = {
  id: true,
  slug: true,
  name: true,
  parentId: true,
  maxDevices: true,
  maxSubtenants: true,
  smsMode: true,
  smsQuotaMonthly: true,
  planCode: true,
  createdAt: true,
} satisfies Prisma.TenantSelect;

@Injectable()
export class TenantsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly network: NetworkServersService,
  ) {}

  async create(dto: CreateTenantDto) {
    const existing = await this.prisma.tenant.findUnique({
      where: { slug: dto.slug },
    });
    if (existing)
      throw new ConflictException(`le locataire ${dto.slug} existe déjà`);
    return this.prisma.tenant.create({
      data: { slug: dto.slug, name: dto.name },
      select: TENANT_FIELDS,
    });
  }

  list(ids: string[] | 'all') {
    return this.prisma.tenant.findMany({
      where: ids === 'all' ? undefined : { id: { in: ids } },
      select: TENANT_FIELDS,
      orderBy: { name: 'asc' },
    });
  }

  async get(id: string) {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id },
      select: {
        ...TENANT_FIELDS,
        parent: { select: { id: true, name: true } },
        _count: {
          select: {
            devices: true,
            projects: true,
            memberships: true,
            subtenants: true,
          },
        },
      },
    });
    if (!tenant) throw new NotFoundException('locataire introuvable');
    return tenant;
  }

  // --- Sous-espaces ---

  /** Crée un sous-espace ; son identifiant court est préfixé par celui du parent. */
  async createSubtenant(parentId: string, dto: CreateSubtenantDto) {
    const parent = await this.prisma.tenant.findUnique({
      where: { id: parentId },
      include: { _count: { select: { subtenants: true } } },
    });
    if (!parent) throw new NotFoundException('locataire introuvable');
    if (parent.parentId)
      throw new BadRequestException(
        'un sous-espace ne peut pas avoir de sous-espace',
      );
    if (
      parent.maxSubtenants !== null &&
      parent._count.subtenants >= parent.maxSubtenants
    )
      throw new ConflictException(
        `quota de sous-espaces atteint (${parent.maxSubtenants})`,
      );
    const slug = `${parent.slug}-${dto.slug}`;
    if (slug.length > 64)
      throw new BadRequestException('identifiant court trop long');
    if (await this.prisma.tenant.findUnique({ where: { slug } }))
      throw new ConflictException(`le sous-espace ${slug} existe déjà`);
    const created = await this.prisma.tenant.create({
      data: { slug, name: dto.name, parentId, maxDevices: dto.maxDevices },
      select: TENANT_FIELDS,
    });
    // Parent raccordé au réseau LoRaWAN : le sous-espace reçoit son application.
    await this.network.afterSubtenantCreated(created.id, parentId);
    return created;
  }

  async listSubtenants(parentId: string) {
    return this.prisma.tenant.findMany({
      where: { parentId },
      select: {
        ...TENANT_FIELDS,
        _count: { select: { devices: true, memberships: true } },
      },
      orderBy: { name: 'asc' },
    });
  }

  update(id: string, dto: UpdateTenantDto) {
    return this.prisma.tenant.update({
      where: { id },
      data: {
        name: dto.name,
        maxDevices: dto.maxDevices,
        maxSubtenants: dto.maxSubtenants,
        smsQuotaMonthly: dto.smsQuotaMonthly,
      },
      select: TENANT_FIELDS,
    });
  }

  /** Supprime un espace vide (sans objet, compte MQTT ni sous-espace). */
  async remove(id: string) {
    const t = await this.prisma.tenant.findUnique({
      where: { id },
      include: {
        _count: {
          select: { devices: true, mqttCredentials: true, subtenants: true },
        },
      },
    });
    if (!t) throw new NotFoundException('locataire introuvable');
    const { devices, mqttCredentials, subtenants } = t._count;
    if (devices || mqttCredentials || subtenants)
      throw new ConflictException(
        'espace non vide : supprimez d’abord ses objets, comptes MQTT et sous-espaces',
      );
    await this.prisma.tenant.delete({ where: { id } });
  }

  // --- Membres ---

  async addMember(tenantId: string, dto: AddMemberDto) {
    const email = dto.email.toLowerCase();
    let user = await this.prisma.user.findUnique({ where: { email } });
    if (!user) {
      if (!dto.name || !dto.password) {
        throw new BadRequestException(
          'nouveau compte : name et password (10 caractères min.) requis',
        );
      }
      user = await this.prisma.user.create({
        data: {
          email,
          name: dto.name,
          passwordHash: await hashPassword(dto.password),
        },
      });
    }
    const membership = await this.prisma.membership.upsert({
      where: { userId_tenantId: { userId: user.id, tenantId } },
      create: { userId: user.id, tenantId, role: dto.role },
      update: { role: dto.role },
    });
    return {
      userId: user.id,
      email: user.email,
      name: user.name,
      role: membership.role,
    };
  }

  async listMembers(tenantId: string) {
    const rows = await this.prisma.membership.findMany({
      where: { tenantId },
      include: { user: true },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((m) => ({
      userId: m.userId,
      email: m.user.email,
      name: m.user.name,
      role: m.role,
    }));
  }

  async removeMember(tenantId: string, userId: string) {
    const { count } = await this.prisma.membership.deleteMany({
      where: { tenantId, userId },
    });
    if (count === 0) throw new NotFoundException('membre introuvable');
  }

  // --- Clés API ---

  async createApiKey(tenantId: string, name: string) {
    const { key, prefix, keyHash } = generateApiKey();
    const record = await this.prisma.apiKey.create({
      data: { tenantId, name, prefix, keyHash },
    });
    // La clé complète n'est renvoyée qu'une seule fois.
    return { id: record.id, name, prefix, key, createdAt: record.createdAt };
  }

  listApiKeys(tenantId: string) {
    return this.prisma.apiKey.findMany({
      where: { tenantId },
      select: {
        id: true,
        name: true,
        prefix: true,
        createdAt: true,
        lastUsedAt: true,
        revokedAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async revokeApiKey(tenantId: string, id: string) {
    const { count } = await this.prisma.apiKey.updateMany({
      where: { id, tenantId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (count === 0)
      throw new NotFoundException('clé introuvable ou déjà révoquée');
  }
}
