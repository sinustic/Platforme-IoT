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
  Put,
  Query,
} from '@nestjs/common';
import { IsIn, IsOptional } from 'class-validator';
import { AccessService } from '../auth/access.service.js';
import { CurrentPrincipal } from '../auth/decorators.js';
import type { Principal } from '../auth/principal.js';
import { LorawanDevicesService } from '../network-servers/lorawan-devices.service.js';
import {
  CreateDeviceDto,
  ImportLorawanDevicesDto,
  LorawanKeyDto,
  UpdateDeviceDto,
} from './device.dto.js';
import { DevicesService } from './devices.service.js';
import {
  DeviceLocationService,
  LOCATION_PERIODS,
  type LocationPeriod,
} from '../location/device-location.service.js';

class LocationQuery {
  @IsOptional()
  @IsIn(Object.keys(LOCATION_PERIODS))
  period?: LocationPeriod;
}

@ApiTags('Objets')
@Controller()
export class DevicesController {
  constructor(
    private readonly devices: DevicesService,
    private readonly access: AccessService,
    private readonly lorawan: LorawanDevicesService,
    private readonly location: DeviceLocationService,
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

  // --- LoRaWAN ---

  /**
   * Position approchée d'après les passerelles qui ont reçu l'objet
   * (`period` : 24h ou 7d). Rôle : lecteur.
   */
  @Get('devices/:id/location/estimate')
  async locationEstimate(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() q: LocationQuery,
  ) {
    const device = await this.access.assertDevice(p, id, 'VIEWER');
    return this.location.estimate(device, q.period ?? '24h');
  }

  /** État de l'objet dans le serveur réseau de son espace (présence, session, dernière trame). */
  @Get('devices/:id/lorawan')
  async lorawanStatus(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const device = await this.access.assertDevice(p, id, 'VIEWER');
    return this.lorawan.status(device);
  }

  /** Remplace l'AppKey OTAA dans le serveur réseau. Rôle : opérateur. */
  @Put('devices/:id/lorawan/key')
  @HttpCode(204)
  async lorawanKey(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: LorawanKeyDto,
  ) {
    const device = await this.access.assertDevice(p, id, 'OPERATOR');
    await this.lorawan.setKey(device, dto.appKey.toLowerCase());
  }

  /** Écarts entre l'application ChirpStack de l'espace et ses objets dans SinusIoT. Rôle : administrateur. */
  @Get('tenants/:tenantId/lorawan/reconciliation')
  reconciliation(
    @CurrentPrincipal() p: Principal,
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
  ) {
    this.access.assertTenant(p, tenantId, 'ADMIN');
    return this.lorawan.reconcile(tenantId);
  }

  /** Importe des objets présents seulement dans ChirpStack. Rôle : administrateur. */
  @Post('tenants/:tenantId/lorawan/import')
  @HttpCode(200)
  importLorawan(
    @CurrentPrincipal() p: Principal,
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Body() dto: ImportLorawanDevicesDto,
  ) {
    this.access.assertTenant(p, tenantId, 'ADMIN');
    return this.devices.importLorawan(tenantId, dto.devEuis);
  }
}
