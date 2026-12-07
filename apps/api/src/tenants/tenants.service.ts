import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { generateApiKey } from '../auth/api-key.util.js';
import { hashPassword } from '../auth/password.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AddMemberDto, CreateTenantDto } from './tenant.dto.js';

@Injectable()
export class TenantsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreateTenantDto) {
    const existing = await this.prisma.tenant.findUnique({
      where: { slug: dto.slug },
    });
    if (existing)
      throw new ConflictException(`le locataire ${dto.slug} existe déjà`);
    return this.prisma.tenant.create({ data: dto });
  }

  list(ids: string[] | 'all') {
    return this.prisma.tenant.findMany({
      where: ids === 'all' ? undefined : { id: { in: ids } },
      orderBy: { name: 'asc' },
    });
  }

  async get(id: string) {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id },
      include: {
        _count: {
          select: { devices: true, projects: true, memberships: true },
        },
      },
    });
    if (!tenant) throw new NotFoundException('locataire introuvable');
    return tenant;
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
