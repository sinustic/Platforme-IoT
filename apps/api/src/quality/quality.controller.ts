import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Query,
  Res,
} from '@nestjs/common';
import { ApiProduces, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  Max,
  Min,
} from 'class-validator';
import type { Response } from 'express';
import { AccessService } from '../auth/access.service.js';
import { CurrentPrincipal } from '../auth/decorators.js';
import type { Principal } from '../auth/principal.js';
import type { CsvDialect } from '../measurements/csv.js';
import { qualityCsv, type QualityTable } from './quality-csv.js';
import { QualityService } from './quality.service.js';

class QualityQuery {
  /** Début (inclus), ISO 8601. Par défaut : 30 jours avant `to`. */
  @IsOptional()
  @IsDateString()
  from?: string;

  /** Fin (exclue), ISO 8601. Par défaut : maintenant. */
  @IsOptional()
  @IsDateString()
  to?: string;

  /** Silence, en minutes, au-delà duquel le fonctionnement est interrompu (défaut 60). */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10_080)
  gapMinutes?: number;
}

class QualityCsvQuery extends QualityQuery {
  /** `devices` (défaut), `alerts` (délais des SMS) ou `gateways`. */
  @IsOptional()
  @IsIn(['devices', 'alerts', 'gateways'])
  table?: QualityTable;

  /** `comma` (défaut, CSV standard) ou `semicolon` (Excel en français). */
  @IsOptional()
  @IsIn(['comma', 'semicolon'])
  sep?: CsvDialect;
}

@ApiTags('Qualité de service')
@Controller()
export class QualityController {
  constructor(
    private readonly quality: QualityService,
    private readonly access: AccessService,
  ) {}

  /**
   * Indicateurs de qualité de l'espace sur la période : taux de réception,
   * continuité, facteurs d'étalement, autonomie projetée, délai entre la
   * mesure et le SMS d'alerte, disponibilité des passerelles utilisées.
   * Rôle : lecteur.
   */
  @Get('tenants/:id/quality')
  tenant(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) tenantId: string,
    @Query() q: QualityQuery,
  ) {
    this.access.assertTenant(p, tenantId, 'VIEWER');
    return this.quality.tenant(tenantId, q);
  }

  /** Les mêmes indicateurs en CSV, pour un rapport de bilan. Rôle : lecteur. */
  @Get('tenants/:id/quality/export.csv')
  @ApiProduces('text/csv')
  async tenantCsv(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) tenantId: string,
    @Query() q: QualityCsvQuery,
    @Res() res: Response,
  ) {
    this.access.assertTenant(p, tenantId, 'VIEWER');
    const report = await this.quality.tenant(tenantId, q);
    const table = q.table ?? 'devices';
    const day = (s: string) => s.slice(0, 10);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="qualite-${table}_${day(report.from)}_${day(report.to)}.csv"`,
    );
    res.end(qualityCsv(report, table, q.sep ?? 'comma'));
  }

  /** Vue réseau : toutes les passerelles et la collecte. Opérateurs de la plateforme. */
  @Get('network/quality')
  network(@CurrentPrincipal() p: Principal, @Query() q: QualityQuery) {
    this.access.assertSuperAdmin(p);
    return this.quality.network(q);
  }
}
