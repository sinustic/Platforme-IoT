import { Module } from '@nestjs/common';
import { IngestModule } from '../ingest/ingest.module.js';
import { MqttIngestService } from './mqtt-ingest.service.js';

@Module({ imports: [IngestModule], providers: [MqttIngestService] })
export class MqttModule {}
