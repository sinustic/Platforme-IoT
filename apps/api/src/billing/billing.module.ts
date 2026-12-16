import { Module } from '@nestjs/common';
import { BillingController } from './billing.controller.js';
import { UsageService } from './usage.service.js';

@Module({
  controllers: [BillingController],
  providers: [UsageService],
  exports: [UsageService],
})
export class BillingModule {}
