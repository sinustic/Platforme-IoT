import { ApiExcludeController } from '@nestjs/swagger';
import {
  Controller,
  Get,
  Headers,
  NotFoundException,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { timingSafeEqual } from 'node:crypto';
import { Public } from '../auth/decorators.js';
import { registry } from './metrics.js';
import { StorageService } from '../storage/storage.service.js';

/** Compare deux chaînes en temps constant. */
function sameSecret(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * Indicateurs au format Prometheus. Lu par Prometheus sur le réseau interne
 * (http://api:3000/api/v1/metrics) ; Caddy ne l'expose pas sur Internet.
 * Si METRICS_TOKEN est défini, il faut `Authorization: Bearer <jeton>`.
 */
@Public()
@ApiExcludeController()
@Controller('metrics')
export class MetricsController {
  constructor(private readonly storage: StorageService) {}

  @Get()
  async metrics(
    @Headers('authorization') auth: string | undefined,
    @Res() res: Response,
  ) {
    const token = process.env.METRICS_TOKEN;
    if (token && !sameSecret(auth ?? '', `Bearer ${token}`)) {
      throw new NotFoundException();
    }
    await this.storage.refreshGauges();
    res.setHeader('Content-Type', registry.contentType);
    res.send(await registry.metrics());
  }
}
