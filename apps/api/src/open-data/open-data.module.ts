import { Module } from '@nestjs/common';
import { MeasurementsModule } from '../measurements/measurements.module.js';
import { OpenDataController } from './open-data.controller.js';

@Module({
  imports: [MeasurementsModule],
  controllers: [OpenDataController],
})
export class OpenDataModule {}
