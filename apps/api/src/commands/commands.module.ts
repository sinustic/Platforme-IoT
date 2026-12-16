import { Module } from '@nestjs/common';
import { IngestModule } from '../ingest/ingest.module.js';
import { MqttModule } from '../mqtt/mqtt.module.js';
import { NetworkServersModule } from '../network-servers/network-servers.module.js';
import { CommandsController } from './commands.controller.js';
import { CommandsService } from './commands.service.js';

@Module({
  imports: [IngestModule, MqttModule, NetworkServersModule],
  controllers: [CommandsController],
  providers: [CommandsService],
})
export class CommandsModule {}
