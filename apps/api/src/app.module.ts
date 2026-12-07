import { Module } from '@nestjs/common';
import { HealthModule } from './health/health.module.js';
import { IngestModule } from './ingest/ingest.module.js';

@Module({
  imports: [HealthModule, IngestModule],
})
export class AppModule {}
