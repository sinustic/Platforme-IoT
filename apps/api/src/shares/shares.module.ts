import { Module } from '@nestjs/common';
import { MeasurementsModule } from '../measurements/measurements.module.js';
import { SharedDashboardController } from './shared-dashboard.controller.js';
import { SharesController } from './shares.controller.js';
import { SharesService } from './shares.service.js';

@Module({
  imports: [MeasurementsModule],
  controllers: [SharesController, SharedDashboardController],
  providers: [SharesService],
})
export class SharesModule {}
