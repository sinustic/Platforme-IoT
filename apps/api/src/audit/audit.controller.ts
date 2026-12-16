import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsDateString,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  Min,
} from 'class-validator';
import { AccessService } from '../auth/access.service.js';
import { CurrentPrincipal } from '../auth/decorators.js';
import type { Principal } from '../auth/principal.js';
import { AUDIT_RETENTION_DAYS, AuditService } from './audit.service.js';

export class AuditQueryDto {
  /** Entrées antérieures à cette date (pagination : valeur `next` de la page précédente). */
  @IsOptional()
  @IsDateString()
  before?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;

  /** Filtre sur l'action (texte contenu, ex. `api-keys`, `auth.login`). */
  @IsOptional()
  @IsString()
  @Length(1, 120)
  action?: string;

  /** Filtre sur l'auteur (identifiant du compte, de la clé ou du client). */
  @IsOptional()
  @IsUUID()
  actorId?: string;
}

const query = (q: AuditQueryDto) => ({
  before: q.before ? new Date(q.before) : undefined,
  limit: q.limit,
  action: q.action,
  actorId: q.actorId,
});

/** Journal d'audit, conservé 12 mois. Lecture : administrateur de l'espace ou super-admin. */
@ApiTags('Journal d’audit')
@Controller()
export class AuditController {
  constructor(
    private readonly audit: AuditService,
    private readonly access: AccessService,
  ) {}

  /** Journal d'un espace (administrateur de l'espace). */
  @Get('tenants/:tenantId/audit')
  async forTenant(
    @CurrentPrincipal() p: Principal,
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Query() q: AuditQueryDto,
  ) {
    this.access.assertUser(p);
    this.access.assertTenant(p, tenantId, 'ADMIN');
    return {
      retentionDays: AUDIT_RETENTION_DAYS,
      ...(await this.audit.list({ ...query(q), tenantId })),
    };
  }

  /** Journal de toute la plateforme, connexions comprises (super-admin). */
  @Get('audit')
  async all(@CurrentPrincipal() p: Principal, @Query() q: AuditQueryDto) {
    this.access.assertSuperAdmin(p);
    return {
      retentionDays: AUDIT_RETENTION_DAYS,
      ...(await this.audit.list(query(q))),
    };
  }
}
