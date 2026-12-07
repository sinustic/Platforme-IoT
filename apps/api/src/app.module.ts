import { Module } from '@nestjs/common';
import { DevicesModule } from './devices/devices.module.js';
import { HealthModule } from './health/health.module.js';
import { IngestModule } from './ingest/ingest.module.js';
import { MeasurementsModule } from './measurements/measurements.module.js';
import { MqttModule } from './mqtt/mqtt.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { TenantsModule } from './tenants/tenants.module.js';

@Module({
  imports: [
    PrismaModule,
    HealthModule,
    TenantsModule,
    DevicesModule,
    MeasurementsModule,
    IngestModule,
    MqttModule,
  ],
})
export class AppModule {}
