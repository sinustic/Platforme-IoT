import {
  Body,
  ConflictException,
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Res,
} from '@nestjs/common';
import { ApiProduces, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { AccessService } from '../auth/access.service.js';
import { CurrentPrincipal } from '../auth/decorators.js';
import type { Principal } from '../auth/principal.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  PeriodQuery,
  PLAN_CODES,
  SetTenantPlanDto,
  UpdatePlanDto,
  UsageExportQuery,
  type PlanCodeValue,
} from './billing.dto.js';
import { usageCsv } from './usage-csv.js';
import { UsageService } from './usage.service.js';

const PLAN_ORDER: Record<PlanCodeValue, number> = {
  EDUCATION: 0,
  STARTUP: 1,
  ENTERPRISE: 2,
};

@ApiTags('Offres et usage')
@Controller()
export class BillingController {
  constructor(
    private readonly usage: UsageService,
    private readonly access: AccessService,
    private readonly prisma: PrismaService,
  ) {}

  /** Offres et leur grille (montants en FCFA). Tout compte connecté. */
  @Get('plans')
  async plans() {
    const plans = await this.prisma.plan.findMany();
    return plans.sort((a, b) => PLAN_ORDER[a.code] - PLAN_ORDER[b.code]);
  }

  /** Modifie la grille d'une offre. Opérateur de la plateforme. */
  @Patch('plans/:code')
  updatePlan(
    @CurrentPrincipal() p: Principal,
    @Param('code', new ParseEnumPipe(PLAN_CODES)) code: PlanCodeValue,
    @Body() dto: UpdatePlanDto,
  ) {
    this.access.assertSuperAdmin(p);
    return this.prisma.plan.update({ where: { code }, data: dto });
  }

  /** Attribue une offre à un espace principal (null : non facturé). Opérateur de la plateforme. */
  @Put('tenants/:id/plan')
  async setPlan(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SetTenantPlanDto,
  ) {
    this.access.assertSuperAdmin(p);
    const t = await this.prisma.tenant.findUnique({ where: { id } });
    if (!t) throw new NotFoundException('locataire introuvable');
    if (t.parentId)
      throw new ConflictException(
        "un sous-espace n'a pas d'offre : il est facturé avec son espace parent",
      );
    const updated = await this.prisma.tenant.update({
      where: { id },
      data: { planCode: dto.planCode },
      select: { id: true, planCode: true },
    });
    return updated;
  }

  /**
   * Usage d'un espace principal sur un mois, sous-espaces compris : objets
   * actifs (au moins un message), messages, SMS de la plateforme et montant.
   * Rôle : administrateur.
   */
  @Get('tenants/:id/usage')
  tenantUsage(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() q: PeriodQuery,
  ) {
    this.access.assertTenant(p, id, 'ADMIN');
    return this.usage.forTenant(id, q.month);
  }

  /** Relevés mensuels clôturés d'un espace principal. Rôle : administrateur. */
  @Get('tenants/:id/usage/history')
  tenantHistory(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    this.access.assertTenant(p, id, 'ADMIN');
    return this.usage.history(id);
  }

  /** Usage de tous les espaces principaux sur un mois. Opérateur de la plateforme. */
  @Get('usage')
  all(@CurrentPrincipal() p: Principal, @Query() q: PeriodQuery) {
    this.access.assertSuperAdmin(p);
    return this.usage.all(q.month);
  }

  /** Le même tableau en CSV, pour la facturation. Opérateur de la plateforme. */
  @Get('usage/export.csv')
  @ApiProduces('text/csv')
  async export(
    @CurrentPrincipal() p: Principal,
    @Query() q: UsageExportQuery,
    @Res() res: Response,
  ) {
    this.access.assertSuperAdmin(p);
    const reports = await this.usage.all(q.month);
    const month = this.usage.period(q.month).key;
    res
      .status(200)
      .type('text/csv; charset=utf-8')
      .attachment(`usage-${month}.csv`)
      .send(usageCsv(reports, q.sep ?? 'semicolon'));
  }

  /** Fige les relevés d'un mois terminé (fait aussi chaque 1er du mois). Opérateur de la plateforme. */
  @Post('usage/close')
  close(@CurrentPrincipal() p: Principal, @Query() q: PeriodQuery) {
    this.access.assertSuperAdmin(p);
    this.access.assertUser(p);
    return this.usage.close(this.usage.period(q.month).key);
  }
}
