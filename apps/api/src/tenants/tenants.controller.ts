import { ApiTags } from '@nestjs/swagger';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { AccessService } from '../auth/access.service.js';
import { CurrentPrincipal } from '../auth/decorators.js';
import type { Principal } from '../auth/principal.js';
import {
  AddMemberDto,
  CreateApiKeyDto,
  CreateTenantDto,
} from './tenant.dto.js';
import { TenantsService } from './tenants.service.js';

@ApiTags('Locataires')
@Controller('tenants')
export class TenantsController {
  constructor(
    private readonly tenants: TenantsService,
    private readonly access: AccessService,
  ) {}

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
