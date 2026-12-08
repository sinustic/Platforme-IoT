import { ApiTags } from '@nestjs/swagger';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { AccessService } from '../auth/access.service.js';
import { CurrentPrincipal } from '../auth/decorators.js';
import type { Principal } from '../auth/principal.js';
import {
  AddMemberDto,
  CreateApiKeyDto,
  CreateSubtenantDto,
  CreateTenantDto,
  UpdateTenantDto,
} from './tenant.dto.js';
import { TenantsService } from './tenants.service.js';

@ApiTags('Locataires')
@Controller('tenants')
export class TenantsController {
  constructor(
    private readonly tenants: TenantsService,
    private readonly access: AccessService,
    private readonly prisma: PrismaService,
  ) {}

  private async parentOf(id: string): Promise<string | null> {
    const t = await this.prisma.tenant.findUnique({
      where: { id },
      select: { parentId: true },
    });
    if (!t) throw new NotFoundException('locataire introuvable');
    return t.parentId;
  }

  @Post()
  create(@CurrentPrincipal() p: Principal, @Body() dto: CreateTenantDto) {
    this.access.assertSuperAdmin(p);
    return this.tenants.create(dto);
  }

  @Get()
  list(@CurrentPrincipal() p: Principal) {
    return this.tenants.list(this.access.visibleTenantIds(p));
  }

  @Get(':id')
  get(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    this.access.assertTenant(p, id, 'VIEWER');
    return this.tenants.get(id);
  }

  /** Modifie le nom ou les quotas d'un espace (droits selon le champ, voir le schéma). */
  @Patch(':id')
  async update(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTenantDto,
  ) {
    this.access.assertUser(p);
    this.access.assertTenant(
      p,
      id,
      dto.name === undefined ? 'VIEWER' : 'ADMIN',
    );
    const parentId = await this.parentOf(id);
    if (dto.maxSubtenants !== undefined || dto.smsQuotaMonthly !== undefined)
      this.access.assertSuperAdmin(p);
    if (dto.maxDevices !== undefined) {
      if (parentId) this.access.assertTenant(p, parentId, 'ADMIN');
      else this.access.assertSuperAdmin(p);
    }
    return this.tenants.update(id, dto);
  }

  /** Supprime un espace vide : sous-espace par l'administrateur du parent, espace principal par la plateforme. */
  @Delete(':id')
  @HttpCode(204)
  async remove(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    this.access.assertUser(p);
    this.access.assertTenant(p, id, 'VIEWER');
    const parentId = await this.parentOf(id);
    if (parentId) this.access.assertTenant(p, parentId, 'ADMIN');
    else this.access.assertSuperAdmin(p);
    await this.tenants.remove(id);
  }

  /** Sous-espaces (ex. un par cours), avec leurs nombres d'objets et de membres. Rôle : administrateur. */
  @Get(':id/subtenants')
  listSubtenants(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    this.access.assertTenant(p, id, 'ADMIN');
    return this.tenants.listSubtenants(id);
  }

  /** Crée un sous-espace. Les administrateurs de l'espace en sont aussi administrateurs. */
  @Post(':id/subtenants')
  createSubtenant(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateSubtenantDto,
  ) {
    this.access.assertUser(p);
    this.access.assertTenant(p, id, 'ADMIN');
    return this.tenants.createSubtenant(id, dto);
  }

  @Post(':id/members')
  addMember(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AddMemberDto,
  ) {
    this.access.assertTenant(p, id, 'ADMIN');
    this.access.assertUser(p);
    return this.tenants.addMember(id, dto);
  }

  @Get(':id/members')
  listMembers(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    this.access.assertTenant(p, id, 'ADMIN');
    return this.tenants.listMembers(id);
  }

  @Delete(':id/members/:userId')
  @HttpCode(204)
  removeMember(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('userId', ParseUUIDPipe) userId: string,
  ) {
    this.access.assertTenant(p, id, 'ADMIN');
    this.access.assertUser(p);
    return this.tenants.removeMember(id, userId);
  }

  @Post(':id/api-keys')
  createApiKey(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateApiKeyDto,
  ) {
    this.access.assertTenant(p, id, 'ADMIN');
    this.access.assertUser(p);
    return this.tenants.createApiKey(id, dto.name);
  }

  @Get(':id/api-keys')
  listApiKeys(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    this.access.assertTenant(p, id, 'ADMIN');
    return this.tenants.listApiKeys(id);
  }

  @Delete(':id/api-keys/:keyId')
  @HttpCode(204)
  revokeApiKey(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('keyId', ParseUUIDPipe) keyId: string,
  ) {
    this.access.assertTenant(p, id, 'ADMIN');
    this.access.assertUser(p);
    return this.tenants.revokeApiKey(id, keyId);
  }
}
