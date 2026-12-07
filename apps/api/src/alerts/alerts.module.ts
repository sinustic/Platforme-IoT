import { Module } from '@nestjs/common';
import { WebhooksModule } from '../webhooks/webhooks.module.js';
import { AlertsController } from './alerts.controller.js';
import { AlertsService } from './alerts.service.js';
import { EmailSender, SmsSender } from './senders.js';

@Module({
  imports: [WebhooksModule],
  controllers: [AlertsController],
  providers: [AlertsService, SmsSender, EmailSender],
  exports: [AlertsService, SmsSender, EmailSender],
})
export class AlertsModule {}
