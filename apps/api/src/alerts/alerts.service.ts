import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import type { Alert, AlertRule, Device } from '../generated/prisma/client.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  judgeNumber,
  judgeState,
  normalizeState,
  openedText,
  ratePerHour,
  reminderText,
  resolvedText,
  testText,
  type Observed,
  type Operator,
  type Verdict,
} from './conditions.js';
import { WebhooksService } from '../webhooks/webhooks.service.js';
import { EmailSender, SmsSender } from './senders.js';

/** Verrou PostgreSQL : une seule instance de l'API cherche les objets muets à la fois. */
const SILENCE_LOCK = 0x51_4c_45_4e; // « SLEN »
/** Même principe pour les conditions qui durent et les relances. */
const FOLLOW_UP_LOCK = 0x41_4c_46_55; // « ALFU »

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

  /** Appelé après chaque message stocké ; `at` : date d'observation du message. */
  async evaluateMessage(
    device: Device,
    measurements: IncomingMeasurement[],
    at: Date = new Date(),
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
      if (!values.has(rule.measurement ?? '')) continue;
      const judged = await this.judge(
        rule,
        device,
        values.get(rule.measurement ?? ''),
        at,
      );
      if (judged)
        await this.apply(rule, device, judged.verdict, judged.value, at);
    }
  }

  /** Verdict d'une règle de seuil, de vitesse ou d'état pour une valeur reçue. */
  private async judge(
    rule: AlertRule,
    device: Device,
    raw: unknown,
    at: Date,
  ): Promise<{ verdict: Verdict; value: Observed } | null> {
    if (rule.kind === 'STATE') {
      const verdict = judgeState(rule.stateValue ?? '', raw);
      const value =
        verdict &&
        (typeof raw === 'string' ||
          typeof raw === 'boolean' ||
          typeof raw === 'number')
          ? normalized(raw)
          : null;
      return verdict && value !== null ? { verdict, value } : null;
    }
    if (typeof raw !== 'number' || rule.threshold === null) return null;
    const op = rule.operator as Operator;
    if (rule.kind === 'THRESHOLD') {
      return {
        verdict: judgeNumber(
          op,
          raw,
          rule.threshold,
          rule.thresholdHigh ?? undefined,
          rule.hysteresis ?? 0,
        ),
        value: raw,
      };
    }
    // Vitesse : variation par heure depuis la plus ancienne mesure de la fenêtre.
    const windowMs = (rule.windowMinutes ?? 60) * 60_000;
    const first = await this.prisma.measurement.findFirst({
      where: {
        deviceId: device.id,
        name: rule.measurement ?? '',
        valueNum: { not: null },
        time: { gte: new Date(at.getTime() - windowMs), lt: at },
      },
      orderBy: { time: 'asc' },
    });
    if (!first || first.valueNum === null) return null;
    // Au moins la moitié de la fenêtre entre les deux points, pour ne pas
    // extrapoler un bruit de mesure sur une heure.
    const rate = ratePerHour(
      { time: first.time, value: first.valueNum },
      { time: at, value: raw },
      windowMs / 2,
    );
    if (rate === null) return null;
    return {
      verdict: judgeNumber(
        op,
        rate,
        rule.threshold,
        rule.thresholdHigh ?? undefined,
        rule.hysteresis ?? 0,
      ),
      value: Math.round(rate * 1000) / 1000,
    };
  }

  /**
   * Applique un verdict. Avec une durée, la condition doit tenir sans
   * interruption : on note depuis quand, et l'alerte s'ouvre quand le délai
   * est atteint (au message suivant ou par la vérification de chaque minute).
   */
  private async apply(
    rule: AlertRule,
    device: Device,
    verdict: Verdict,
    value: Observed,
    at: Date,
  ): Promise<void> {
    if (verdict === 'breach') {
      if (!rule.durationMinutes) {
        await this.open(rule, device, value);
        return;
      }
      const key = { ruleId: rule.id, deviceId: device.id };
      const cond = await this.prisma.alertCondition.upsert({
        where: { ruleId_deviceId: key },
        create: { ...key, since: at, value },
        update: { value },
      });
      const lasted = (at.getTime() - cond.since.getTime()) / 60_000;
      if (lasted >= rule.durationMinutes)
        await this.open(rule, device, value, Math.round(lasted));
      return;
    }
    // La condition est interrompue : le compte à rebours repart de zéro.
    if (rule.durationMinutes)
      await this.prisma.alertCondition.deleteMany({
        where: { ruleId: rule.id, deviceId: device.id },
      });
    if (verdict === 'clear') await this.resolveActive(rule, device, value);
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

  /**
   * Chaque minute : ouvre les alertes dont la condition dure depuis assez
   * longtemps sans nouveau message, et relance les alertes non prises en charge.
   */
  @Interval('alerts-follow-up', 60_000)
  async followUp(
    now = new Date(),
  ): Promise<{ opened: number; reminded: number }> {
    return this.prisma.$transaction(
      async (tx) => {
        const [{ locked }] = await tx.$queryRaw<[{ locked: boolean }]>`
          SELECT pg_try_advisory_xact_lock(${FOLLOW_UP_LOCK}) AS locked`;
        if (!locked) return { opened: 0, reminded: 0 };

        const lasting = await tx.$queryRaw<
          Array<{ ruleId: string; deviceId: string }>
        >`
          SELECT c.rule_id AS "ruleId", c.device_id AS "deviceId"
          FROM alert_conditions c
          JOIN alert_rules r ON r.id = c.rule_id
          JOIN devices d ON d.id = c.device_id
          WHERE r.enabled AND d.enabled AND r.duration_minutes > 0
            AND c.since <= ${now}::timestamptz - make_interval(mins => r.duration_minutes)
            AND NOT EXISTS (
              SELECT 1 FROM alerts a
              WHERE a.rule_id = c.rule_id AND a.device_id = c.device_id AND a.status <> 'RESOLVED'
            )`;
        let opened = 0;
        for (const { ruleId, deviceId } of lasting) {
          const [rule, device, cond] = await Promise.all([
            this.prisma.alertRule.findUniqueOrThrow({ where: { id: ruleId } }),
            this.prisma.device.findUniqueOrThrow({ where: { id: deviceId } }),
            this.prisma.alertCondition.findUniqueOrThrow({
              where: { ruleId_deviceId: { ruleId, deviceId } },
            }),
          ]);
          const value = cond.value as Observed | null;
          const lasted = Math.round(
            (now.getTime() - cond.since.getTime()) / 60_000,
          );
          if (await this.open(rule, device, value ?? undefined, lasted))
            opened++;
        }

        const due = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT a.id FROM alerts a
          JOIN alert_rules r ON r.id = a.rule_id
          WHERE a.status = 'OPEN' AND r.repeat_minutes IS NOT NULL
            AND a.reminder_count < r.max_repeats
            AND coalesce(a.last_notified_at, a.opened_at)
                <= ${now}::timestamptz - make_interval(mins => r.repeat_minutes)`;
        let reminded = 0;
        for (const { id } of due) if (await this.remind(id, now)) reminded++;
        return { opened, reminded };
      },
      { timeout: 30_000 },
    );
  }

  /** Relance une alerte ouverte : mêmes destinataires, plus ceux de l'escalade. */
  private async remind(alertId: string, now: Date): Promise<boolean> {
    const alert = await this.prisma.alert.findUniqueOrThrow({
      where: { id: alertId },
      include: { rule: true },
    });
    // Mise à jour conditionnelle : une prise en charge entre-temps l'emporte.
    const { count } = await this.prisma.alert.updateMany({
      where: {
        id: alertId,
        status: 'OPEN',
        reminderCount: alert.reminderCount,
      },
      data: { reminderCount: { increment: 1 }, lastNotifiedAt: now },
    });
    if (!count) return false;
    const n = alert.reminderCount + 1;
    const text = reminderText(
      alert.message,
      n,
      alert.rule.maxRepeats,
      alert.openedAt,
      now,
    );
    this.logger.log(text);
    const smsTo = [
      ...new Set([...alert.rule.smsTo, ...alert.rule.escalateSmsTo]),
    ];
    await this.notify(alert, alert.rule, 'reminder', text, smsTo);
    return true;
  }

  /** Envoi d'essai daté à tous les destinataires de la règle, tracé comme les autres. */
  async test(rule: AlertRule, now = new Date()) {
    const text = testText(rule.name, now);
    const smsTo = [...new Set([...rule.smsTo, ...rule.escalateSmsTo])];
    const results = await this.notify(null, rule, 'test', text, smsTo);
    const ok = results.every((r) => r.ok);
    await this.prisma.alertRule.update({
      where: { id: rule.id },
      data: { lastTestAt: now, lastTestOk: ok },
    });
    return { text, sentAt: now, ok, results };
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
    value?: Observed,
    lastedMinutes?: number,
  ): Promise<Alert | null> {
    let alert: Alert;
    try {
      alert = await this.prisma.alert.create({
        data: {
          tenantId: rule.tenantId,
          ruleId: rule.id,
          deviceId: device.id,
          severity: rule.severity,
          value: typeof value === 'number' ? value : null,
          message: openedText(rule, device.name, value, lastedMinutes),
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
    value?: Observed,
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
    alert: Alert | null,
    rule: AlertRule,
    event: 'opened' | 'reminder' | 'resolved' | 'test',
    text: string,
    smsTo: string[] = rule.smsTo,
  ) {
    const subject = text.replace(/^\[SinusIoT\] /, 'SinusIoT : ').split(',')[0];
    const jobs = [
      ...smsTo.map((to) => ({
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
    return Promise.all(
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
              alertId: alert?.id ?? null,
              ruleId: alert ? null : rule.id,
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
        return { channel: job.channel, to: job.to, ok: !error, error };
      }),
    );
  }
}

/** Valeur d'état telle qu'elle sera affichée et stockée. */
function normalized(raw: string | boolean | number): string {
  return normalizeState(raw) ?? String(raw);
}
