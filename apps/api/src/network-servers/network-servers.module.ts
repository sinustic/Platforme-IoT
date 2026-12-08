import { Module } from '@nestjs/common';
import { NetworkDrivers } from './network-driver.js';
import {
  NetworkServersController,
  TenantNetworkController,
} from './network-servers.controller.js';
import { NetworkServersService } from './network-servers.service.js';
import { LorawanDevicesService } from './lorawan-devices.service.js';

@Module({
  controllers: [NetworkServersController, TenantNetworkController],
  providers: [NetworkServersService, NetworkDrivers, LorawanDevicesService],
  exports: [NetworkServersService, LorawanDevicesService],
})
export class NetworkServersModule {}
