import { Module } from '@nestjs/common';
import { AlertsModule } from '../alerts/alerts.module.js';
import { SmsSettingsController } from './sms-settings.controller.js';
import { SmsSettingsService } from './sms-settings.service.js';

@Module({
  imports: [AlertsModule],
  controllers: [SmsSettingsController],
  providers: [SmsSettingsService],
})
export class SmsModule {}
