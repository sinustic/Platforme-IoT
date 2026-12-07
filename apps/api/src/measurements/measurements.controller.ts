import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { MeasurementsQuery } from './measurements.query.js';
import { MeasurementsService } from './measurements.service.js';

@Controller('devices/:deviceId/measurements')
export class MeasurementsController {
  constructor(private readonly measurements: MeasurementsService) {}

  @Get()
  list(
    @Param('deviceId', ParseUUIDPipe) deviceId: string,
    @Query() query: MeasurementsQuery,
  ) {
    return this.measurements.list(deviceId, query);
  }

  @Get('latest')
  latest(@Param('deviceId', ParseUUIDPipe) deviceId: string) {
    return this.measurements.latest(deviceId);
  }
}
