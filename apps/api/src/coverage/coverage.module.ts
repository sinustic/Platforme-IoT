import { Module } from '@nestjs/common';
import {
  NetworkCoverageController,
  TenantCoverageController,
} from './coverage.controller.js';
import { CoverageService } from './coverage.service.js';

@Module({
  controllers: [NetworkCoverageController, TenantCoverageController],
  providers: [CoverageService],
})
export class CoverageModule {}
