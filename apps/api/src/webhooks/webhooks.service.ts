import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import type { Prisma, Webhook } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { newWebhookSecret, nextDelayMs, sign } from './signature.js';
import type {
  CreateWebhookDto,
  UpdateWebhookDto,
  WebhookEventKind,
} from './webhook.dto.js';
import { checkUrl } from './webhook-url.js';

/** Envois abandonnés d'affilée avant désactivation automatique. */
const DISABLE_AFTER = 10;
const CLAIM = 20;
const TIMEOUT_MS = 10_000;
/** Une tentative réservée et non terminée (instance arrêtée) est reprise après ce délai. */
const LEASE_S = 60;
const KEEP_DAYS = 30;

/** Ce qui est renvoyé au client : jamais le secret, sauf à la création. */
const PUBLIC_FIELDS = {
  id: true,
  tenantId: true,
  deviceId: true,
  name: true,
  url: true,
  events: true,
  enabled: true,
  failureStreak: true,
  disabledReason: true,
  lastSuccessAt: true,
  lastFailureAt: true,
  createdAt: true,
  device: { select: { id: true, name: true } },
} satisfies Prisma.WebhookSelect;

export interface DeviceRef {
  id: string;
  tenantId: string;
  name: string;
  externalId: string;
  source: string;
}

/**
 * Webhooks : chaque événement crée un envoi en base, qu'un répartiteur
 * expédie aussitôt, signé, puis retente en cas d'échec (30 s, 2 min, 10 min,
 * 1 h, 6 h). Les envois survivent à un redémarrage de l'API.
 */
@Injectable()
export class WebhooksService {
  private readonly logger = new Logger(WebhooksService.name);
  private running: Promise<void> | null = null;
  private again = false;

  constructor(private readonly prisma: PrismaService) {}

  // --- Gestion ---

  list(tenantId: string) {
    return this.prisma.webhook.findMany({
      where: { tenantId },
      select: PUBLIC_FIELDS,
      orderBy: { createdAt: 'desc' },
    });
  }

  async get(id: string) {
    const hook = await this.prisma.webhook.findUnique({
      where: { id },
      select: PUBLIC_FIELDS,
    });
    if (!hook) throw new NotFoundException('webhook introuvable');
    return hook;
  }

  private async assertUrl(url: string) {
    const problem = await checkUrl(url);
    if (problem) throw new BadRequestException(`url : ${problem}`);
  }

  private async assertDevice(tenantId: string, deviceId?: string | null) {
    if (!deviceId) return;
    const device = await this.prisma.device.findFirst({
      where: { id: deviceId, tenantId },
    });
    if (!device)
      throw new BadRequestException('objet inconnu dans ce locataire');
  }

  async create(tenantId: string, dto: CreateWebhookDto) {
    await this.assertUrl(dto.url);
    await this.assertDevice(tenantId, dto.deviceId);
    const secret = newWebhookSecret();
    const hook = await this.prisma.webhook.create({
      data: {
        tenantId,
        name: dto.name,
        url: dto.url,
        events: dto.events,
        deviceId: dto.deviceId,
        secret,
      },
      select: PUBLIC_FIELDS,
    });
    return { ...hook, secret };
  }

  async update(hook: { id: string; tenantId: string }, dto: UpdateWebhookDto) {
    if (dto.url) await this.assertUrl(dto.url);
    await this.assertDevice(hook.tenantId, dto.deviceId);
    return this.prisma.webhook.update({
      where: { id: hook.id },
      data: {
        name: dto.name,
        url: dto.url,
        events: dto.events,
        deviceId: dto.deviceId,
        enabled: dto.enabled,
        ...(dto.enabled ? { failureStreak: 0, disabledReason: null } : {}),
      },
      select: PUBLIC_FIELDS,
    });
  }

  async rotateSecret(id: string) {
    const secret = newWebhookSecret();
    await this.prisma.webhook.update({ where: { id }, data: { secret } });
    return { secret };
  }

  deliveries(webhookId: string) {
    return this.prisma.webhookDelivery.findMany({
      where: { webhookId },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }

  async retry(deliveryId: string) {
    return this.prisma.webhookDelivery
      .update({
        where: { id: deliveryId },
        data: { status: 'PENDING', nextAttemptAt: new Date(), attempts: 0 },
      })
      .finally(() => this.kick());
  }

  async test(webhookId: string) {
    const delivery = await this.prisma.webhookDelivery.create({
      data: {
        webhookId,
        event: 'webhook.test',
        payload: { message: 'Envoi de test depuis SinusIoT' },
      },
    });
    this.kick();
    return delivery;
  }

  // --- Événements ---

  /** Message stocké : `measurement.received`. */
  async onMeasurement(
    device: DeviceRef,
    message: {
      id: string;
      observedAt: string;
      receivedAt: string;
      measurements: Array<{ name: string; value: string | number | boolean }>;
    },
  ) {
    await this.enqueue(device, 'measurement', 'measurement.received', {
      device: deviceView(device),
      messageId: message.id,
      observedAt: message.observedAt,
      receivedAt: message.receivedAt,
      measurements: Object.fromEntries(
        message.measurements.map((m) => [m.name, m.value]),
      ),
    });
  }

  /** Alerte ouverte ou terminée : `alert.opened`, `alert.resolved`. */
  async onAlert(
    device: DeviceRef,
    event: 'opened' | 'resolved',
    alert: {
      id: string;
      severity: string;
      value: number | null;
      message: string;
      openedAt: Date;
      resolvedAt?: Date | null;
    },
    rule: { id: string; name: string; kind: string },
  ) {
    await this.enqueue(device, 'alert', `alert.${event}`, {
      device: deviceView(device),
      alert: {
        id: alert.id,
        severity: alert.severity,
        value: alert.value,
        message: alert.message,
        openedAt: alert.openedAt.toISOString(),
        resolvedAt: alert.resolvedAt?.toISOString() ?? null,
      },
      rule,
    });
  }

  private async enqueue(
    device: DeviceRef,
    kind: WebhookEventKind,
    event: string,
    payload: Prisma.InputJsonObject,
  ) {
    const hooks = await this.prisma.webhook.findMany({
      where: {
        tenantId: device.tenantId,
        enabled: true,
        events: { has: kind },
        OR: [{ deviceId: null }, { deviceId: device.id }],
      },
      select: { id: true },
    });
    if (!hooks.length) return;
    await this.prisma.webhookDelivery.createMany({
      data: hooks.map((h) => ({ webhookId: h.id, event, payload })),
    });
    this.kick();
  }

  // --- Répartiteur ---

  /** Lance un passage du répartiteur sans attendre (un seul à la fois par instance). */
  kick() {
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = this.drain()
      .catch((e) => this.logger.error(`répartiteur : ${String(e)}`))
      .finally(() => {
        this.running = null;
        if (this.again) {
          this.again = false;
          this.kick();
        }
      });
  }

  /** Filet de sécurité : reprises programmées et envois d'une instance arrêtée. */
  @Interval('webhooks-dispatch', 5_000)
  tick() {
    this.kick();
  }

  /** Attend la fin du passage en cours (tests, arrêt). */
  async idle() {
    while (this.running) await this.running;
  }

  private async drain() {
    for (;;) {
      // Réserve les envois dus : SKIP LOCKED les répartit entre instances.
      const claimed = await this.prisma.$queryRaw<Array<{ id: string }>>`
        UPDATE webhook_deliveries SET next_attempt_at = now() + make_interval(secs => ${LEASE_S})
        WHERE id IN (
          SELECT id FROM webhook_deliveries
          WHERE status = 'PENDING' AND next_attempt_at <= now()
          ORDER BY next_attempt_at
          FOR UPDATE SKIP LOCKED
          LIMIT ${CLAIM}
        )
        RETURNING id`;
      if (!claimed.length) return;
      await Promise.all(claimed.map((c) => this.deliver(c.id)));
    }
  }

  private async deliver(id: string) {
    const d = await this.prisma.webhookDelivery.findUnique({
      where: { id },
      include: { webhook: true },
    });
    if (!d || d.status !== 'PENDING') return;
    const hook = d.webhook;
    if (!hook.enabled && d.event !== 'webhook.test') {
      await this.prisma.webhookDelivery.update({
        where: { id },
        data: { status: 'FAILED', lastError: 'webhook désactivé' },
      });
      return;
    }

    const attempts = d.attempts + 1;
    const { ok, status, error } = await this.post(
      hook,
      d.id,
      d.event,
      d.createdAt,
      d.payload,
    );
    if (ok) {
      await this.prisma.$transaction([
        this.prisma.webhookDelivery.update({
          where: { id },
          data: {
            status: 'SUCCEEDED',
            attempts,
            lastStatusCode: status,
            lastError: null,
            deliveredAt: new Date(),
          },
        }),
        this.prisma.webhook.update({
          where: { id: hook.id },
          data: { lastSuccessAt: new Date(), failureStreak: 0 },
        }),
      ]);
      return;
    }

    const delay = nextDelayMs(attempts);
    await this.prisma.webhookDelivery.update({
      where: { id },
      data: {
        attempts,
        lastStatusCode: status,
        lastError: error,
        ...(delay === null
          ? { status: 'FAILED' }
          : { nextAttemptAt: new Date(Date.now() + delay) }),
      },
    });
    if (delay === null) await this.abandoned(hook);
  }

  /** Un envoi abandonné de plus : désactive le webhook après 10 d'affilée. */
  private async abandoned(hook: Webhook) {
    const updated = await this.prisma.webhook.update({
      where: { id: hook.id },
      data: { failureStreak: { increment: 1 }, lastFailureAt: new Date() },
    });
    if (updated.enabled && updated.failureStreak >= DISABLE_AFTER) {
      await this.prisma.webhook.update({
        where: { id: hook.id },
        data: {
          enabled: false,
          disabledReason: `désactivé après ${DISABLE_AFTER} envois abandonnés d’affilée`,
        },
      });
      this.logger.warn(`webhook ${hook.id} désactivé (${hook.url})`);
    }
  }

  private async post(
    hook: Webhook,
    deliveryId: string,
    event: string,
    createdAt: Date,
    data: Prisma.JsonValue,
  ): Promise<{ ok: boolean; status: number | null; error: string | null }> {
    // Revérifiée à chaque envoi : le nom a pu changer d'adresse depuis.
    const problem = await checkUrl(hook.url);
    if (problem) return { ok: false, status: null, error: problem };
    const body = JSON.stringify({
      id: deliveryId,
      event,
      createdAt: createdAt.toISOString(),
      tenantId: hook.tenantId,
      data,
    });
    const timestamp = Math.floor(Date.now() / 1000);
    try {
      const res = await fetch(hook.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'SinusIoT-Webhook/1',
          'X-SinusIoT-Event': event,
          'X-SinusIoT-Delivery': deliveryId,
          'X-SinusIoT-Timestamp': String(timestamp),
          'X-SinusIoT-Signature': `sha256=${sign(hook.secret, timestamp, body)}`,
        },
        body,
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      await res.body?.cancel().catch(() => undefined);
      return res.ok
        ? { ok: true, status: res.status, error: null }
        : {
            ok: false,
            status: res.status,
            error: `réponse HTTP ${res.status}`,
          };
    } catch (e) {
      const cause = (e as { cause?: { code?: string } }).cause?.code;
      const msg =
        e instanceof Error && e.name === 'TimeoutError'
          ? `pas de réponse en ${TIMEOUT_MS / 1000} s`
          : (cause ?? (e instanceof Error ? e.message : String(e)));
      return { ok: false, status: null, error: msg };
    }
  }

  /** Purge horaire du journal des envois terminés de plus de 30 jours. */
  @Interval('webhooks-purge', 3600_000)
  async purge() {
    await this.prisma.webhookDelivery.deleteMany({
      where: {
        status: { not: 'PENDING' },
        createdAt: { lt: new Date(Date.now() - KEEP_DAYS * 86400_000) },
      },
    });
  }
}

const deviceView = (d: DeviceRef) => ({
  id: d.id,
  name: d.name,
  externalId: d.externalId,
  source: d.source,
});
