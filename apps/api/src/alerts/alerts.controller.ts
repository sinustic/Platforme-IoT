import { ApiTags } from '@nestjs/swagger';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { AccessService } from '../auth/access.service.js';
import { CurrentPrincipal } from '../auth/decorators.js';
import type { Principal } from '../auth/principal.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  AlertsQuery,
  CreateAlertRuleDto,
  UpdateAlertRuleDto,
} from './alert-rule.dto.js';
import { AlertsService } from './alerts.service.js';

@ApiTags('Alertes')
@Controller()
export class AlertsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly alerts: AlertsService,
    private readonly access: AccessService,
  ) {}

  // --- Règles ---

  @Get('tenants/:tenantId/alert-rules')
  listRules(
    @CurrentPrincipal() p: Principal,
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
  ) {
    this.access.assertTenant(p, tenantId, 'VIEWER');
    return this.prisma.alertRule.findMany({
      where: { tenantId },
      include: { device: { select: { id: true, name: true } } },
      orderBy: { createdAt: 'desc' },
    });
  }

  @Post('tenants/:tenantId/alert-rules')
  async createRule(
    @CurrentPrincipal() p: Principal,
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Body() dto: CreateAlertRuleDto,
  ) {
    this.access.assertTenant(p, tenantId, 'OPERATOR');
    if (dto.deviceId) {
      const device = await this.prisma.device.findFirst({
        where: { id: dto.deviceId, tenantId },
      });
      if (!device)
        throw new NotFoundException('objet introuvable dans ce locataire');
    }
    const threshold = dto.kind === 'THRESHOLD';
    return this.prisma.alertRule.create({
      data: {
        tenantId,
        deviceId: dto.deviceId ?? null,
        name: dto.name,
        kind: dto.kind,
        severity: dto.severity ?? 'WARNING',
        measurement: threshold ? dto.measurement : null,
        operator: threshold ? dto.operator : null,
        threshold: threshold ? dto.threshold : null,
        silenceMinutes: threshold ? null : dto.silenceMinutes,
        smsTo: dto.smsTo ?? [],
        emailTo: dto.emailTo ?? [],
        enabled: dto.enabled ?? true,
      },
    });
  }

  @Patch('alert-rules/:id')
  async updateRule(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateAlertRuleDto,
  ) {
    const rule = await this.ruleFor(p, id);
    this.access.assertTenant(p, rule.tenantId, 'OPERATOR');
    const threshold = rule.kind === 'THRESHOLD';
    return this.prisma.alertRule.update({
      where: { id },
      data: {
        ...dto,
        operator: threshold ? dto.operator : undefined,
        threshold: threshold ? dto.threshold : undefined,
        silenceMinutes: threshold ? undefined : dto.silenceMinutes,
      },
    });
  }

  @Delete('alert-rules/:id')
  @HttpCode(204)
  async deleteRule(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const rule = await this.ruleFor(p, id);
    this.access.assertTenant(p, rule.tenantId, 'OPERATOR');
    await this.prisma.alertRule.delete({ where: { id } });
  }

  // --- Alertes ---

  @Get('tenants/:tenantId/alerts')
  listAlerts(
    @CurrentPrincipal() p: Principal,
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Query() q: AlertsQuery,
  ) {
    this.access.assertTenant(p, tenantId, 'VIEWER');
    const status = q.status ?? 'active';
    return this.prisma.alert.findMany({
      where: {
        tenantId,
        deviceId: q.deviceId,
        status:
          status === 'active'
            ? { not: 'RESOLVED' }
            : status === 'resolved'
              ? 'RESOLVED'
              : undefined,
      },
      include: {
        device: { select: { id: true, name: true } },
        rule: { select: { id: true, name: true, kind: true } },
        acknowledgedBy: { select: { id: true, name: true } },
      },
      orderBy: { openedAt: 'desc' },
      take: 200,
    });
  }

  @Get('alerts/:id')
  async getAlert(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const alert = await this.prisma.alert.findUnique({
      where: { id },
      include: {
        device: { select: { id: true, name: true } },
        rule: true,
        acknowledgedBy: { select: { id: true, name: true } },
        notifications: { orderBy: { sentAt: 'asc' } },
      },
    });
    if (!alert) throw new NotFoundException('alerte introuvable');
    this.access.assertTenant(p, alert.tenantId, 'VIEWER');
    return alert;
  }

  @Post('alerts/:id/acknowledge')
  @HttpCode(200)
  async acknowledge(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const alert = await this.prisma.alert.findUnique({ where: { id } });
    if (!alert) throw new NotFoundException('alerte introuvable');
    this.access.assertTenant(p, alert.tenantId, 'OPERATOR');
    this.access.assertUser(p);
    return this.alerts.acknowledge(id, p.kind === 'user' ? p.userId : '');
  }

  private async ruleFor(p: Principal, id: string) {
    const rule = await this.prisma.alertRule.findUnique({ where: { id } });
    // Même réponse qu'une règle inexistante pour un locataire inaccessible.
    if (!rule) throw new NotFoundException('règle introuvable');
    this.access.assertTenant(p, rule.tenantId, 'VIEWER');
    return rule;
  }
}
