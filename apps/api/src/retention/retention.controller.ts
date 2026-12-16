import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Put,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsInt, IsOptional } from 'class-validator';
import { AccessService } from '../auth/access.service.js';
import { CurrentPrincipal } from '../auth/decorators.js';
import type { Principal } from '../auth/principal.js';
import { RetentionService, type RetentionPatch } from './retention.service.js';

/** Durées en jours ; `null` rétablit la durée par défaut de la plateforme. */
export class UpdateRetentionDto {
  @IsOptional()
  @IsInt()
  measurements?: number | null;

  @IsOptional()
  @IsInt()
  uplinks?: number | null;

  @IsOptional()
  @IsInt()
  alerts?: number | null;
}

@ApiTags('Conservation des données')
@Controller('tenants/:tenantId/retention')
export class RetentionController {
  constructor(
    private readonly retention: RetentionService,
    private readonly access: AccessService,
  ) {}

  /** Durées de conservation par catégorie, avec les défauts et les bornes. */
  @Get()
  get(
    @CurrentPrincipal() p: Principal,
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
  ) {
    this.access.assertTenant(p, tenantId, 'VIEWER');
    return this.retention.describe(tenantId);
  }

  /** Modifie les durées (administrateur). Les données plus anciennes sont supprimées à la purge suivante (3 h). */
  @Put()
  update(
    @CurrentPrincipal() p: Principal,
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Body() dto: UpdateRetentionDto,
  ) {
    this.access.assertUser(p);
    this.access.assertTenant(p, tenantId, 'ADMIN');
    const patch: RetentionPatch = {};
    for (const [k, v] of Object.entries(dto))
      if (v !== undefined) patch[k] = v as number | null;
    return this.retention.update(tenantId, patch);
  }
}
