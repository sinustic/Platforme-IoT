import { Module } from '@nestjs/common';
import { AlertsModule } from '../alerts/alerts.module.js';
import { NetworkServersModule } from '../network-servers/network-servers.module.js';
import { DefaultServerGatewaySource, GatewaySource } from './gateway-source.js';
import { NetworkController } from './network.controller.js';
import { NetworkService } from './network.service.js';

@Module({
  imports: [AlertsModule, NetworkServersModule],
  controllers: [NetworkController],
  providers: [
    NetworkService,
    { provide: GatewaySource, useClass: DefaultServerGatewaySource },
  ],
})
export class NetworkModule {}
