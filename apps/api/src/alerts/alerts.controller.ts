import { ApiTags } from '@nestjs/swagger';
import {
  BadRequestException,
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
import { RANGE_OPERATORS, type Operator } from './conditions.js';
import type { AlertRule } from '../generated/prisma/client.js';

type RuleShape = Pick<
  AlertRule,
  | 'kind'
  | 'operator'
  | 'threshold'
  | 'thresholdHigh'
  | 'durationMinutes'
  | 'hysteresis'
>;

/** Cohérence d'une règle une fois les champs fusionnés (création ou modification). */
function checkRule(r: RuleShape) {
  const op = r.operator as Operator | null;
  const range = !!op && RANGE_OPERATORS.includes(op);
  if (r.kind === 'RATE' && range)
    throw new BadRequestException(
      'une vitesse se compare à un seuil, pas à une plage',
    );
  if ((r.kind === 'THRESHOLD' || r.kind === 'RATE') && range) {
    if (r.thresholdHigh === null || r.threshold === null)
      throw new BadRequestException(
        'une plage demande threshold (bas) et thresholdHigh (haut)',
      );
    if (r.thresholdHigh <= r.threshold)
      throw new BadRequestException(
        'thresholdHigh doit être supérieur à threshold',
      );
    if (
      op === 'outside' &&
      (r.hysteresis ?? 0) * 2 >= r.thresholdHigh - r.threshold
    )
      throw new BadRequestException('hystérésis trop grande pour cette plage');
  }
  if (r.kind === 'SILENCE' && (r.durationMinutes || r.hysteresis))
    throw new BadRequestException(
      'durée et hystérésis ne s’appliquent pas au silence',
    );
  if (r.kind === 'STATE' && r.hysteresis)
    throw new BadRequestException('pas d’hystérésis pour un état');
}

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
    const k = dto.kind;
    const numeric = k === 'THRESHOLD' || k === 'RATE';
    const range = numeric && RANGE_OPERATORS.includes(dto.operator as Operator);
    const data = {
      tenantId,
      deviceId: dto.deviceId ?? null,
      name: dto.name,
      kind: k,
      severity: dto.severity ?? 'WARNING',
      measurement: k === 'SILENCE' ? null : (dto.measurement ?? null),
      operator: numeric ? (dto.operator ?? null) : null,
      threshold: numeric ? (dto.threshold ?? null) : null,
      thresholdHigh: range ? (dto.thresholdHigh ?? null) : null,
      windowMinutes: k === 'RATE' ? (dto.windowMinutes ?? null) : null,
      stateValue: k === 'STATE' ? (dto.stateValue?.trim() ?? null) : null,
      durationMinutes: k === 'SILENCE' ? null : dto.durationMinutes || null,
      hysteresis: numeric ? dto.hysteresis || null : null,
      silenceMinutes: k === 'SILENCE' ? (dto.silenceMinutes ?? null) : null,
      smsTo: dto.smsTo ?? [],
      emailTo: dto.emailTo ?? [],
      repeatMinutes: dto.repeatMinutes ?? null,
      maxRepeats: dto.maxRepeats ?? 3,
      escalateSmsTo: dto.escalateSmsTo ?? [],
      enabled: dto.enabled ?? true,
    };
    checkRule(data);
    return this.prisma.alertRule.create({ data });
  }

  @Patch('alert-rules/:id')
  async updateRule(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateAlertRuleDto,
  ) {
    const rule = await this.ruleFor(p, id);
    this.access.assertTenant(p, rule.tenantId, 'OPERATOR');
    const k = rule.kind;
    const numeric = k === 'THRESHOLD' || k === 'RATE';
    const operator = numeric ? (dto.operator ?? rule.operator) : null;
    const range = RANGE_OPERATORS.includes(operator as Operator);
    const merged = {
      kind: k,
      operator,
      threshold: numeric ? (dto.threshold ?? rule.threshold) : null,
      thresholdHigh: range ? (dto.thresholdHigh ?? rule.thresholdHigh) : null,
      durationMinutes:
        k === 'SILENCE'
          ? null
          : dto.durationMinutes === undefined
            ? rule.durationMinutes
            : dto.durationMinutes || null,
      hysteresis: !numeric
        ? null
        : dto.hysteresis === undefined
          ? rule.hysteresis
          : dto.hysteresis || null,
    };
    checkRule(merged);
    const conditionChanged = (
      [
        'operator',
        'threshold',
        'thresholdHigh',
        'windowMinutes',
        'stateValue',
        'durationMinutes',
        'hysteresis',
      ] as const
    ).some((f) => dto[f] !== undefined);
    const update = this.prisma.alertRule.update({
      where: { id },
      data: {
        name: dto.name,
        severity: dto.severity,
        smsTo: dto.smsTo,
        emailTo: dto.emailTo,
        enabled: dto.enabled,
        repeatMinutes: dto.repeatMinutes,
        maxRepeats: dto.maxRepeats,
        escalateSmsTo: dto.escalateSmsTo,
        ...merged,
        kind: undefined,
        windowMinutes: k === 'RATE' ? dto.windowMinutes : undefined,
        stateValue: k === 'STATE' ? dto.stateValue?.trim() : undefined,
        silenceMinutes: k === 'SILENCE' ? dto.silenceMinutes : undefined,
      },
    });
    if (!conditionChanged) return update;
    // Nouvelle condition : les comptes à rebours en cours ne valent plus.
    const [updated] = await this.prisma.$transaction([
      update,
      this.prisma.alertCondition.deleteMany({ where: { ruleId: id } }),
    ]);
    return updated;
  }

  /** Envoi d'essai daté à tous les destinataires de la règle. */
  @Post('alert-rules/:id/test')
  @HttpCode(200)
  async testRule(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const rule = await this.ruleFor(p, id);
    this.access.assertTenant(p, rule.tenantId, 'OPERATOR');
    if (
      !rule.smsTo.length &&
      !rule.emailTo.length &&
      !rule.escalateSmsTo.length
    )
      throw new BadRequestException(
        'aucun destinataire à prévenir pour cette règle',
      );
    return this.alerts.test(rule);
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
