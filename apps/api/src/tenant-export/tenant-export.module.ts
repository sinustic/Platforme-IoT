import { Module } from '@nestjs/common';
import { RetentionModule } from '../retention/retention.module.js';
import { TenantExportController } from './tenant-export.controller.js';
import { TenantExportService } from './tenant-export.service.js';

@Module({
  imports: [RetentionModule],
  controllers: [TenantExportController],
  providers: [TenantExportService],
})
export class TenantExportModule {}
