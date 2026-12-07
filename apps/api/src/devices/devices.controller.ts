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
import { CreateDeviceDto, UpdateDeviceDto } from './device.dto.js';
import { DevicesService } from './devices.service.js';

@Controller()
export class DevicesController {
  constructor(private readonly devices: DevicesService) {}

  @Post('tenants/:tenantId/devices')
  create(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Body() dto: CreateDeviceDto,
  ) {
    return this.devices.create(tenantId, dto);
  }

  @Get('tenants/:tenantId/devices')
  list(@Param('tenantId', ParseUUIDPipe) tenantId: string) {
    return this.devices.listForTenant(tenantId);
  }

  /** Objets qui ont émis sans être enregistrés : à provisionner. */
  @Get('unknown-devices')
  unknown() {
    return this.devices.listUnknown();
  }

  @Get('devices/:id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.devices.get(id);
  }

  @Patch('devices/:id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateDeviceDto) {
    return this.devices.update(id, dto);
  }

  @Delete('devices/:id')
  @HttpCode(204)
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.devices.remove(id);
  }
}
