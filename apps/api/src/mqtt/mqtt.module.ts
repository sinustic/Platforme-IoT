import { Module } from '@nestjs/common';
import { IngestModule } from '../ingest/ingest.module.js';
import { DynsecService } from './dynsec.service.js';
import { MqttClientService } from './mqtt-client.service.js';
import { MqttCredentialsController } from './mqtt-credentials.controller.js';
import { MqttCredentialsService } from './mqtt-credentials.service.js';
import { MqttIngestService } from './mqtt-ingest.service.js';

@Module({
  imports: [IngestModule],
  controllers: [MqttCredentialsController],
  providers: [
    MqttClientService,
    DynsecService,
    MqttIngestService,
    MqttCredentialsService,
  ],
  exports: [MqttClientService],
})
export class MqttModule {}
