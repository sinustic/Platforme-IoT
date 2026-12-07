import { Module } from '@nestjs/common';
import { AlertsModule } from '../alerts/alerts.module.js';
import { ChirpstackGatewaySource, GatewaySource } from './gateway-source.js';
import { NetworkController } from './network.controller.js';
import { NetworkService } from './network.service.js';

@Module({
  imports: [AlertsModule],
  controllers: [NetworkController],
  providers: [
    NetworkService,
    { provide: GatewaySource, useClass: ChirpstackGatewaySource },
  ],
})
export class NetworkModule {}
