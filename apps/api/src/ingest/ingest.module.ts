import { Module } from '@nestjs/common';
import { IngestController } from './ingest.controller.js';
import { IngestService } from './ingest.service.js';
import { MessageStoreService } from './message-store.service.js';

@Module({
  controllers: [IngestController],
  providers: [IngestService, MessageStoreService],
  exports: [IngestService],
})
export class IngestModule {}
