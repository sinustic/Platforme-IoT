import {
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Query,
  Res,
} from '@nestjs/common';
import { ApiProduces, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsOptional, IsUUID, Matches } from 'class-validator';
import type { Response } from 'express';
import { AccessService } from '../auth/access.service.js';
import { CurrentPrincipal } from '../auth/decorators.js';
import type { Principal } from '../auth/principal.js';
import type { CsvDialect } from '../measurements/csv.js';
import {
  COVERAGE_PERIODS,
  CoverageService,
  type CoverageFilter,
  type CoveragePeriod,
} from './coverage.service.js';
import { CELL_SIZES, type CellSize } from './grid.js';

class CoverageQuery {
  /** `24h`, `7d`, `30d` (défaut) ou `90d`. */
  @IsOptional()
  @IsIn(Object.keys(COVERAGE_PERIODS))
  period?: CoveragePeriod;

  /** Côté d'une maille en mètres : 50, 100, 250 (défaut), 500 ou 1000. */
  @IsOptional()
  @Type(() => Number)
  @IsIn(CELL_SIZES)
  cell?: CellSize;

  /** Un seul objet mappeur. */
  @IsOptional()
  @IsUUID()
  deviceId?: string;

  /** Une seule passerelle (EUI). */
  @IsOptional()
  @Matches(/^[0-9a-fA-F]{16}$/, { message: 'EUI de passerelle attendu' })
  gatewayId?: string;

  /** Export CSV : `comma` (défaut) ou `semicolon` (Excel en français). */
  @IsOptional()
  @IsIn(['comma', 'semicolon'])
  sep?: CsvDialect;
}

const filter = (q: CoverageQuery, tenantId?: string): CoverageFilter => ({
  period: q.period ?? '30d',
  tenantId,
  deviceId: q.deviceId,
  gatewayId: q.gatewayId,
});

/**
 * Carte de couverture de tout le réseau, à partir des trames de tous les
 * objets qui donnent leur position. Réservée aux opérateurs de la plateforme.
 */
@ApiTags('Couverture')
@Controller('network/coverage')
export class NetworkCoverageController {
  constructor(
    private readonly coverage: CoverageService,
    private readonly access: AccessService,
  ) {}

  @Get()
  map(@CurrentPrincipal() p: Principal, @Query() q: CoverageQuery) {
    this.access.assertSuperAdmin(p);
    return this.coverage.map(filter(q), q.cell ?? 250);
  }

  @Get('cells.geojson')
  @Header('Content-Type', 'application/geo+json; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="couverture.geojson"')
  geojson(@CurrentPrincipal() p: Principal, @Query() q: CoverageQuery) {
    this.access.assertSuperAdmin(p);
    return this.coverage.geojson(filter(q), q.cell ?? 250);
  }

  @Get('points.csv')
  @ApiProduces('text/csv')
  async points(
    @CurrentPrincipal() p: Principal,
    @Query() q: CoverageQuery,
    @Res() res: Response,
  ) {
    this.access.assertSuperAdmin(p);
    await this.coverage.streamPointsCsv(
      res,
      filter(q),
      q.sep ?? 'comma',
      'couverture-points',
    );
  }
}

/** Couverture vue par les mappeurs d'un espace. Rôle : lecteur. */
@ApiTags('Couverture')
@Controller('tenants/:id/coverage')
export class TenantCoverageController {
  constructor(
    private readonly coverage: CoverageService,
    private readonly access: AccessService,
  ) {}

  @Get()
  map(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) tenantId: string,
    @Query() q: CoverageQuery,
  ) {
    this.access.assertTenant(p, tenantId, 'VIEWER');
    return this.coverage.map(filter(q, tenantId), q.cell ?? 250);
  }

  @Get('cells.geojson')
  @Header('Content-Type', 'application/geo+json; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="couverture.geojson"')
  geojson(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) tenantId: string,
    @Query() q: CoverageQuery,
  ) {
    this.access.assertTenant(p, tenantId, 'VIEWER');
    return this.coverage.geojson(filter(q, tenantId), q.cell ?? 250);
  }

  @Get('points.csv')
  @ApiProduces('text/csv')
  async points(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) tenantId: string,
    @Query() q: CoverageQuery,
    @Res() res: Response,
  ) {
    this.access.assertTenant(p, tenantId, 'VIEWER');
    await this.coverage.streamPointsCsv(
      res,
      filter(q, tenantId),
      q.sep ?? 'comma',
      'couverture-points',
    );
  }
}
