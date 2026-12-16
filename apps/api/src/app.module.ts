import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { AlertsModule } from './alerts/alerts.module.js';
import { NetworkModule } from './network/network.module.js';
import { WebhooksModule } from './webhooks/webhooks.module.js';
import { OpenDataModule } from './open-data/open-data.module.js';
import { AuthModule } from './auth/auth.module.js';
import { DevicesModule } from './devices/devices.module.js';
import { HealthModule } from './health/health.module.js';
import { IngestModule } from './ingest/ingest.module.js';
import { MeasurementsModule } from './measurements/measurements.module.js';
import { MqttModule } from './mqtt/mqtt.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { TenantsModule } from './tenants/tenants.module.js';
import { SmsModule } from './sms/sms.module.js';
import { NetworkServersModule } from './network-servers/network-servers.module.js';
import { QualityModule } from './quality/quality.module.js';
import { SharesModule } from './shares/shares.module.js';
import { CoverageModule } from './coverage/coverage.module.js';
import { CommandsModule } from './commands/commands.module.js';
import { AuditModule } from './audit/audit.module.js';
import { OAuthModule } from './oauth/oauth.module.js';
import { RetentionModule } from './retention/retention.module.js';
import { TenantExportModule } from './tenant-export/tenant-export.module.js';
import { MetricsModule } from './metrics/metrics.module.js';
import { StorageModule } from './storage/storage.module.js';
import { BillingModule } from './billing/billing.module.js';

@Module({
  imports: [
    ScheduleModule.forRoot(),
    PrismaModule,
    AuditModule,
    AuthModule,
    HealthModule,
    TenantsModule,
    DevicesModule,
    MeasurementsModule,
    IngestModule,
    MqttModule,
    AlertsModule,
    NetworkModule,
    WebhooksModule,
    OpenDataModule,
    SmsModule,
    NetworkServersModule,
    QualityModule,
    SharesModule,
    CoverageModule,
    CommandsModule,
    OAuthModule,
    RetentionModule,
    TenantExportModule,
    StorageModule,
    MetricsModule,
    BillingModule,
  ],
})
export class AppModule {}
