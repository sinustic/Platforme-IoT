import {
  type MiddlewareConsumer,
  Module,
  type NestModule,
} from '@nestjs/common';
import { StorageModule } from '../storage/storage.module.js';
import { MetricsController } from './metrics.controller.js';
import { httpMetrics } from './metrics.middleware.js';

@Module({
  imports: [StorageModule],
  controllers: [MetricsController],
})
export class MetricsModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(httpMetrics).forRoutes('*path');
  }
}
