import { ApiTags } from '@nestjs/swagger';
import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { AccessService } from '../auth/access.service.js';
import { CurrentPrincipal } from '../auth/decorators.js';
import type { Principal } from '../auth/principal.js';
import { MeasurementsQuery, SeriesQuery } from './measurements.query.js';
import { MeasurementsService } from './measurements.service.js';

@ApiTags('Mesures')
@Controller('devices/:deviceId/measurements')
export class MeasurementsController {
  constructor(
    private readonly measurements: MeasurementsService,
    private readonly access: AccessService,
  ) {}

  @Get()
  async list(
    @CurrentPrincipal() p: Principal,
    @Param('deviceId', ParseUUIDPipe) deviceId: string,
    @Query() query: MeasurementsQuery,
  ) {
    await this.access.assertDevice(p, deviceId, 'VIEWER');
    return this.measurements.list(deviceId, query);
  }

  @Get('series')
  async series(
    @CurrentPrincipal() p: Principal,
    @Param('deviceId', ParseUUIDPipe) deviceId: string,
    @Query() query: SeriesQuery,
  ) {
    await this.access.assertDevice(p, deviceId, 'VIEWER');
    return this.measurements.series(deviceId, query);
  }

  @Get('latest')
  async latest(
    @CurrentPrincipal() p: Principal,
    @Param('deviceId', ParseUUIDPipe) deviceId: string,
  ) {
    await this.access.assertDevice(p, deviceId, 'VIEWER');
    return this.measurements.latest(deviceId);
  }
}
