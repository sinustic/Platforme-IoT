import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import type { Alert, AlertRule, Device } from '../generated/prisma/client.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  breaches,
  openedText,
  resolvedText,
  type Operator,
} from './conditions.js';
import { WebhooksService } from '../webhooks/webhooks.service.js';
import { EmailSender, SmsSender } from './senders.js';

/** Verrou PostgreSQL : une seule instance de l'API cherche les objets muets à la fois. */
const SILENCE_LOCK = 0x51_4c_45_4e; // « SLEN »

export interface IncomingMeasurement {
  name: string;
  value: unknown;
}

/**
 * Cycle de vie des alertes : ouverture quand une règle se déclenche,
 * notification (SMS, e-mail), acquittement par un opérateur, résolution
 * automatique au retour à la normale.
 */
@Injectable()
export class AlertsService {
  private readonly logger = new Logger(AlertsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly sms: SmsSender,
    private readonly email: EmailSender,
    private readonly webhooks: WebhooksService,
  ) {}

  /** Appelé après chaque message stocké. */
  async evaluateMessage(
    device: Device,
    measurements: IncomingMeasurement[],
  ): Promise<void> {
    const rules = await this.prisma.alertRule.findMany({
      where: {
        tenantId: device.tenantId,
        enabled: true,
        OR: [{ deviceId: null }, { deviceId: device.id }],
      },
    });
    if (!rules.length) return;
    const values = new Map(measurements.map((m) => [m.name, m.value]));

    for (const rule of rules) {
      if (rule.kind === 'SILENCE') {
        // L'objet parle : fin du silence.
        await this.resolveActive(rule, device);
        continue;
      }
      const value = values.get(rule.measurement ?? '');
      if (typeof value !== 'number' || rule.threshold === null) continue;
      if (breaches(rule.operator as Operator, value, rule.threshold)) {
        await this.open(rule, device, value);
      } else {
        await this.resolveActive(rule, device, value);
      }
    }
  }

  /** Cherche chaque minute les objets muets au-delà du délai de leurs règles. */
  @Interval('alerts-silence', 60_000)
  async checkSilence(): Promise<number> {
    return this.prisma.$transaction(async (tx) => {
      const [{ locked }] = await tx.$queryRaw<[{ locked: boolean }]>`
        SELECT pg_try_advisory_xact_lock(${SILENCE_LOCK}) AS locked`;
      if (!locked) return 0;
      const due = await tx.$queryRaw<
        Array<{ ruleId: string; deviceId: string }>
      >`
        SELECT r.id AS "ruleId", d.id AS "deviceId"
        FROM alert_rules r
        JOIN devices d ON d.tenant_id = r.tenant_id AND (r.device_id IS NULL OR r.device_id = d.id)
        WHERE r.enabled AND r.kind = 'SILENCE' AND d.enabled
          AND d.last_seen_at < now() - make_interval(mins => r.silence_minutes)
          AND NOT EXISTS (
            SELECT 1 FROM alerts a
            WHERE a.rule_id = r.id AND a.device_id = d.id AND a.status <> 'RESOLVED'
          )`;
      let opened = 0;
      for (const { ruleId, deviceId } of due) {
        const [rule, device] = await Promise.all([
          this.prisma.alertRule.findUniqueOrThrow({ where: { id: ruleId } }),
          this.prisma.device.findUniqueOrThrow({ where: { id: deviceId } }),
        ]);
        if (await this.open(rule, device)) opened++;
      }
      return opened;
    });
  }

  async acknowledge(alertId: string, userId: string) {
    const alert = await this.prisma.alert.findUnique({
      where: { id: alertId },
    });
    if (!alert) throw new NotFoundException('alerte introuvable');
    if (alert.status !== 'OPEN') return alert;
    return this.prisma.alert.update({
      where: { id: alertId },
      data: {
        status: 'ACKNOWLEDGED',
        acknowledgedAt: new Date(),
        acknowledgedById: userId,
      },
    });
  }

  /** Ouvre l'alerte si aucune n'est active pour cette règle et cet objet. */
  private async open(
    rule: AlertRule,
    device: Device,
    value?: number,
  ): Promise<Alert | null> {
    let alert: Alert;
    try {
      alert = await this.prisma.alert.create({
        data: {
          tenantId: rule.tenantId,
          ruleId: rule.id,
          deviceId: device.id,
          severity: rule.severity,
          value: value ?? null,
          message: openedText(rule, device.name, value),
        },
      });
    } catch (error) {
      // Déjà ouverte (index unique partiel) : rien à faire.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      )
        return null;
      throw error;
    }
    this.logger.log(alert.message);
    void this.notify(alert, rule, 'opened', alert.message);
    this.toWebhooks(device, 'opened', alert, rule);
    return alert;
  }

  private async resolveActive(
    rule: AlertRule,
    device: Device,
    value?: number,
  ): Promise<void> {
    const active = await this.prisma.alert.findFirst({
      where: {
        ruleId: rule.id,
        deviceId: device.id,
        status: { not: 'RESOLVED' },
      },
    });
    if (!active) return;
    const { count } = await this.prisma.alert.updateMany({
      where: { id: active.id, status: { not: 'RESOLVED' } },
      data: { status: 'RESOLVED', resolvedAt: new Date() },
    });
    if (!count) return;
    const text = resolvedText(rule, device.name, value);
    this.logger.log(text);
    void this.notify(active, rule, 'resolved', text);
    this.toWebhooks(
      device,
      'resolved',
      { ...active, resolvedAt: new Date() },
      rule,
    );
  }

  private toWebhooks(
    device: Device,
    event: 'opened' | 'resolved',
    alert: Alert,
    rule: AlertRule,
  ) {
    void this.webhooks
      .onAlert(device, event, alert, {
        id: rule.id,
        name: rule.name,
        kind: rule.kind,
      })
      .catch((e) => this.logger.error(`webhooks : ${String(e)}`));
  }

  /** Envoie SMS et e-mails sans bloquer l'ingestion ; chaque envoi est tracé. */
  private async notify(
    alert: Alert,
    rule: AlertRule,
    event: 'opened' | 'resolved',
    text: string,
  ) {
    const subject = text.replace(/^\[SinusIoT\] /, 'SinusIoT : ').split(',')[0];
    const jobs = [
      ...rule.smsTo.map((to) => ({
        channel: 'SMS' as const,
        to,
        send: () => this.sms.send(to, text, rule.tenantId),
      })),
      ...rule.emailTo.map((to) => ({
        channel: 'EMAIL' as const,
        to,
        send: () => this.email.send(to, subject, text),
      })),
    ];
    await Promise.all(
      jobs.map(async (job) => {
        let error: string | null = null;
        let route: string | null = null;
        try {
          const r = await job.send();
          if (typeof r === 'string') route = r;
        } catch (e) {
          error = e instanceof Error ? e.message : String(e);
          this.logger.warn(`${job.channel} vers ${job.to} en échec : ${error}`);
        }
        await this.prisma.notification
          .create({
            data: {
              alertId: alert.id,
              channel: job.channel,
              to: job.to,
              event,
              ok: !error,
              error,
              route,
            },
          })
          .catch((e) =>
            this.logger.error(`trace de notification : ${String(e)}`),
          );
      }),
    );
  }
}
