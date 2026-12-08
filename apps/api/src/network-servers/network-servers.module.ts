import { Module } from '@nestjs/common';
import { NetworkDrivers } from './network-driver.js';
import {
  NetworkServersController,
  TenantNetworkController,
} from './network-servers.controller.js';
import { NetworkServersService } from './network-servers.service.js';

@Module({
  controllers: [NetworkServersController, TenantNetworkController],
  providers: [NetworkServersService, NetworkDrivers],
  exports: [NetworkServersService],
})
export class NetworkServersModule {}
