import { Module } from '@nestjs/common';
import { NetworkServersModule } from '../network-servers/network-servers.module.js';
import { DevicesController } from './devices.controller.js';
import { DevicesService } from './devices.service.js';
import { DeviceLocationService } from '../location/device-location.service.js';

@Module({
  imports: [NetworkServersModule],
  controllers: [DevicesController],
  providers: [DevicesService, DeviceLocationService],
  exports: [DevicesService],
})
export class DevicesModule {}
