import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { CreateTenantDto } from './tenant.dto.js';

@Injectable()
export class TenantsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreateTenantDto) {
    const existing = await this.prisma.tenant.findUnique({ where: { slug: dto.slug } });
    if (existing) throw new ConflictException(`le locataire ${dto.slug} existe déjà`);
    return this.prisma.tenant.create({ data: dto });
  }

  list() {
    return this.prisma.tenant.findMany({ orderBy: { name: 'asc' } });
  }

  async get(id: string) {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id },
      include: { _count: { select: { devices: true, projects: true } } },
    });
    if (!tenant) throw new NotFoundException('locataire introuvable');
    return tenant;
  }
}
