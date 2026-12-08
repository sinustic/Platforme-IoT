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
  Put,
} from '@nestjs/common';
import { AccessService } from '../auth/access.service.js';
import { CurrentPrincipal } from '../auth/decorators.js';
import type { Principal } from '../auth/principal.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  CreateNetworkServerDto,
  LinkTenantDto,
  UpdateNetworkServerDto,
} from './network-server.dto.js';
import { NetworkServersService } from './network-servers.service.js';

/** Serveurs réseau LoRaWAN raccordés. Rôle : opérateur de la plateforme. */
@ApiTags('Serveurs réseau')
@Controller('network-servers')
export class NetworkServersController {
  constructor(
    private readonly servers: NetworkServersService,
    private readonly access: AccessService,
  ) {}

  @Get()
  list(@CurrentPrincipal() p: Principal) {
    this.access.assertSuperAdmin(p);
    return this.servers.list();
  }

  /** Ajoute un serveur ; l'adresse et la clé sont vérifiées avant l'enregistrement. */
  @Post()
  create(
    @CurrentPrincipal() p: Principal,
    @Body() dto: CreateNetworkServerDto,
  ) {
    this.access.assertSuperAdmin(p);
    return this.servers.create(dto);
  }

  @Get(':id')
  get(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    this.access.assertSuperAdmin(p);
    return this.servers.get(id);
  }

  @Patch(':id')
  update(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateNetworkServerDto,
  ) {
    this.access.assertSuperAdmin(p);
    return this.servers.update(id, dto);
  }

  /** Retire un serveur auquel aucun espace n'est raccordé. */
  @Delete(':id')
  @HttpCode(204)
  async remove(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    this.access.assertSuperAdmin(p);
    await this.servers.remove(id);
  }

  /** Teste la connexion. */
  @Post(':id/check')
  @HttpCode(200)
  check(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    this.access.assertSuperAdmin(p);
    return this.servers.check(id);
  }

  /** Profils d'objets globaux, communs à tous les espaces raccordés à ce serveur. */
  @Get(':id/device-profiles')
  profiles(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    this.access.assertSuperAdmin(p);
    return this.servers.globalProfiles(id);
  }
}

/** Raccordement d'un espace au réseau LoRaWAN. */
@ApiTags('Serveurs réseau')
@Controller('tenants/:id/network')
export class TenantNetworkController {
  constructor(
    private readonly servers: NetworkServersService,
    private readonly access: AccessService,
    private readonly prisma: PrismaService,
  ) {}

  private async parentOf(id: string) {
    const t = await this.prisma.tenant.findUnique({
      where: { id },
      select: { parentId: true },
    });
    if (!t) throw new NotFoundException('locataire introuvable');
    return t.parentId;
  }

  /** État du raccordement. Rôle : lecteur. */
  @Get()
  get(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    this.access.assertTenant(p, id, 'VIEWER');
    return this.servers.linkOf(id);
  }

  /**
   * Raccorde l'espace : opérateur de la plateforme pour un espace principal,
   * administrateur du parent pour un sous-espace (si le parent est raccordé).
   */
  @Put()
  async link(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: LinkTenantDto,
  ) {
    this.access.assertTenant(p, id, 'VIEWER');
    const parentId = await this.parentOf(id);
    if (parentId) this.access.assertTenant(p, parentId, 'ADMIN');
    else this.access.assertSuperAdmin(p);
    return this.servers.linkTenant(id, dto.networkServerId);
  }

  /** Détache l'espace dans SinusIoT ; rien n'est supprimé dans le serveur réseau. */
  @Delete()
  @HttpCode(204)
  async unlink(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    this.access.assertSuperAdmin(p);
    await this.servers.unlink(id);
  }

  /** Profils d'objets utilisables par l'espace. Rôle : opérateur. */
  @Get('device-profiles')
  profiles(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    this.access.assertTenant(p, id, 'OPERATOR');
    return this.servers.profilesOf(id);
  }
}
