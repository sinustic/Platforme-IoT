import { Module } from '@nestjs/common';
import { ExportController } from './export.controller.js';
import { ExportService } from './export.service.js';
import { MeasurementsController } from './measurements.controller.js';
import { MeasurementsService } from './measurements.service.js';

@Module({
  controllers: [MeasurementsController, ExportController],
  providers: [MeasurementsService, ExportService],
  exports: [MeasurementsService, ExportService],
})
export class MeasurementsModule {}
