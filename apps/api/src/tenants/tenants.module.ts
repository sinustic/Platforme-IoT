import { Module } from '@nestjs/common';
import { NetworkServersModule } from '../network-servers/network-servers.module.js';
import { TenantsController } from './tenants.controller.js';
import { TenantsService } from './tenants.service.js';

@Module({
  imports: [NetworkServersModule],
  controllers: [TenantsController],
  providers: [TenantsService],
})
export class TenantsModule {}
