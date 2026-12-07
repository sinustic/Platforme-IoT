import { ApiTags } from '@nestjs/swagger';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { AccessService } from '../auth/access.service.js';
import { CurrentPrincipal } from '../auth/decorators.js';
import type { Principal } from '../auth/principal.js';
import { CreateDeviceDto, UpdateDeviceDto } from './device.dto.js';
import { DevicesService } from './devices.service.js';

@ApiTags('Objets')
@Controller()
export class DevicesController {
  constructor(
    private readonly devices: DevicesService,
    private readonly access: AccessService,
  ) {}

  @Post('tenants/:tenantId/devices')
  create(
    @CurrentPrincipal() p: Principal,
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Body() dto: CreateDeviceDto,
  ) {
    this.access.assertTenant(p, tenantId, 'OPERATOR');
    return this.devices.create(tenantId, dto);
  }

  @Get('tenants/:tenantId/devices')
  list(
    @CurrentPrincipal() p: Principal,
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
  ) {
    this.access.assertTenant(p, tenantId, 'VIEWER');
    return this.devices.listForTenant(tenantId);
  }

  /** Objets avec dernières valeurs et signal, pour la liste et la carte de l'interface. */
  @Get('tenants/:tenantId/devices/overview')
  overview(
    @CurrentPrincipal() p: Principal,
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
  ) {
    this.access.assertTenant(p, tenantId, 'VIEWER');
    return this.devices.overview(tenantId);
  }

  /** Objets qui ont émis sans être enregistrés : à provisionner (opérateurs plateforme). */
  @Get('unknown-devices')
  unknown(@CurrentPrincipal() p: Principal) {
    this.access.assertSuperAdmin(p);
    return this.devices.listUnknown();
  }

  @Get('devices/:id')
  get(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.access.assertDevice(p, id, 'VIEWER');
  }

  /** Modifie un objet. Rôle : opérateur ; administrateur pour ouvrir ses données (`isPublic`). */
  @Patch('devices/:id')
  async update(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateDeviceDto,
  ) {
    await this.access.assertDevice(
      p,
      id,
      dto.isPublic === undefined ? 'OPERATOR' : 'ADMIN',
    );
    return this.devices.update(id, dto);
  }

  @Delete('devices/:id')
  @HttpCode(204)
  async remove(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.access.assertDevice(p, id, 'ADMIN');
    return this.devices.remove(id);
  }
}
