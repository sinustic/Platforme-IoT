import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Query,
  Res,
} from '@nestjs/common';
import { ApiProduces, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { AccessService } from '../auth/access.service.js';
import { CurrentPrincipal } from '../auth/decorators.js';
import type { Principal } from '../auth/principal.js';
import { ExportQuery } from './export.query.js';
import { ExportService } from './export.service.js';

const slug = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase() || 'export';

@ApiTags('Mesures')
@Controller()
export class ExportController {
  constructor(
    private readonly exporter: ExportService,
    private readonly access: AccessService,
  ) {}

  /**
   * Mesures d'un objet en CSV (colonnes time, device_id, device_name,
   * external_id, name, value). Période d'un an au plus. Rôle : lecteur.
   */
  @Get('devices/:deviceId/measurements/export.csv')
  @ApiProduces('text/csv')
  async device(
    @CurrentPrincipal() p: Principal,
    @Param('deviceId', ParseUUIDPipe) deviceId: string,
    @Query() q: ExportQuery,
    @Res() res: Response,
  ) {
    const device = await this.access.assertDevice(p, deviceId, 'VIEWER');
    await this.exporter.streamCsv(res, { deviceId }, q, slug(device.name));
  }

  /** Mesures de tous les objets du locataire en CSV. Rôle : lecteur. */
  @Get('tenants/:id/measurements/export.csv')
  @ApiProduces('text/csv')
  async tenant(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) tenantId: string,
    @Query() q: ExportQuery,
    @Res() res: Response,
  ) {
    this.access.assertTenant(p, tenantId, 'VIEWER');
    await this.exporter.streamCsv(res, { tenantId }, q, 'mesures');
  }
}
