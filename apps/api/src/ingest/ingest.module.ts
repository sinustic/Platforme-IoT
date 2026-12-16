import { Module } from '@nestjs/common';
import { AlertsModule } from '../alerts/alerts.module.js';
import { WebhooksModule } from '../webhooks/webhooks.module.js';
import { IngestController } from './ingest.controller.js';
import { DownlinkEvents } from './downlink-events.js';
import { IngestService } from './ingest.service.js';
import { MessageStoreService } from './message-store.service.js';

@Module({
  imports: [AlertsModule, WebhooksModule],
  controllers: [IngestController],
  providers: [IngestService, MessageStoreService, DownlinkEvents],
  exports: [IngestService, DownlinkEvents],
})
export class IngestModule {}
