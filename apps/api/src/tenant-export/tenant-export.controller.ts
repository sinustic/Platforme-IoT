import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiProduces, ApiTags } from '@nestjs/swagger';
import { IsBooleanString, IsOptional } from 'class-validator';
import type { Request, Response } from 'express';
import { actorOf, AuditService } from '../audit/audit.service.js';
import { AccessService } from '../auth/access.service.js';
import { CurrentPrincipal } from '../auth/decorators.js';
import type { Principal } from '../auth/principal.js';
import { TenantExportService } from './tenant-export.service.js';

export class TenantExportQuery {
  /** `true` : ajoute les trames reçues (volumineux). */
  @IsOptional()
  @IsBooleanString()
  uplinks?: string;
}

@ApiTags('Export de l’espace')
@Controller()
export class TenantExportController {
  constructor(
    private readonly exporter: TenantExportService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Toutes les données de l'espace en un document JSON (administrateur).
   * Les secrets (mots de passe, clés, secrets de webhooks et de clients) n'y figurent pas.
   */
  @Get('tenants/:tenantId/export.json')
  @ApiProduces('application/json')
  async export(
    @CurrentPrincipal() p: Principal,
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Query() q: TenantExportQuery,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    this.access.assertUser(p);
    this.access.assertTenant(p, tenantId, 'ADMIN');
    const slug = await this.exporter.tenantName(tenantId);
    const uplinks = q.uplinks === 'true';
    await this.audit.record({
      actor: actorOf(p),
      tenantId,
      action: 'tenant.export',
      status: 200,
      ip: req.ip,
      details: { uplinks },
    });
    const day = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="sinusiot-${slug}-${day}.json"`,
    );
    await this.exporter.write(res, tenantId, { uplinks });
    res.end();
  }
}
