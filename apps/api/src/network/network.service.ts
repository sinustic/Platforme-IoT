import {
  ConflictException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import type { Gateway, GatewayState } from '../generated/prisma/client.js';
import { EmailSender, SmsSender } from '../alerts/senders.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { BadGatewayError } from '../network-servers/network-servers.service.js';
import { GatewaySource, type GatewayInput } from './gateway-source.js';
import {
  backOnlineText,
  gatewayState,
  offlineAfterMs,
  offlineText,
} from './gateway-state.js';

/** Verrou PostgreSQL : une seule instance de l'API synchronise les passerelles. */
const SYNC_LOCK = 0x47_57_53_59; // « GWSY »

export const PERIODS = { '24h': 1, '7d': 7, '30d': 30 } as const;
export type Period = keyof typeof PERIODS;

const periodStart = (period: Period, now = Date.now()) =>
  new Date(now - PERIODS[period] * 86400_000);

interface StateEvent {
  kind: 'offline' | 'online';
  gateway: { id: string; name: string };
  text: string;
}

export interface SyncResult {
  skipped?: 'disabled' | 'locked' | 'error';
  gateways: number;
  wentOffline: number;
  backOnline: number;
}

/** Statistiques radio d'une passerelle calculées sur les trames des objets SinusIoT. */
interface RadioRow {
  id: string;
  frames: number;
  devices: number;
  rssi: number | null;
  snr: number | null;
}

const csv = (v?: string) =>
  (v ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

/**
 * Supervision du réseau LoRaWAN : synchronise les passerelles depuis le
 * serveur réseau, détecte les passerelles hors ligne, prévient l'astreinte
 * et calcule le trafic et la qualité radio.
 */
@Injectable()
export class NetworkService {
  private readonly logger = new Logger(NetworkService.name);
  private lastSync: { at: Date; error: string | null } | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly source: GatewaySource,
    private readonly sms: SmsSender,
    private readonly email: EmailSender,
  ) {}

  /** Toutes les minutes : avec un délai de 3 min, une panne est signalée en 4 min au plus. */
  @Interval('network-sync', 60_000)
  async scheduledSync() {
    await this.sync();
  }

  async sync(now = new Date()): Promise<SyncResult> {
    const empty = { gateways: 0, wentOffline: 0, backOnline: 0 };
    if (!this.source.enabled) return { skipped: 'disabled', ...empty };
    let list;
    try {
      list = await this.source.list();
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      this.lastSync = { at: now, error };
      this.logger.error(
        `synchronisation des passerelles impossible : ${error}`,
      );
      return { skipped: 'error', ...empty };
    }
    const offlineAfter = offlineAfterMs();

    const events = await this.prisma.$transaction(async (tx) => {
      const [{ locked }] = await tx.$queryRaw<[{ locked: boolean }]>`
        SELECT pg_try_advisory_xact_lock(${SYNC_LOCK}) AS locked`;
      if (!locked) return null;
      const known = new Map(
        (await tx.gateway.findMany()).map((g) => [g.id, g]),
      );
      const out: StateEvent[] = [];

      for (const g of list) {
        const prev = known.get(g.id);
        const state = gatewayState(g.lastSeenAt, now, offlineAfter);
        const changed = prev?.state !== state;
        const data = {
          name: g.name,
          description: g.description,
          latitude: g.latitude,
          longitude: g.longitude,
          lastSeenAt: g.lastSeenAt,
          state,
          syncedAt: now,
          ...(changed ? { stateSince: now } : {}),
        };
        await tx.gateway.upsert({
          where: { id: g.id },
          create: { id: g.id, ...data },
          update: data,
        });
        if (!changed) continue;

        if (state === 'OFFLINE' && g.lastSeenAt) {
          const open = await tx.gatewayIncident.findFirst({
            where: { gatewayId: g.id, endedAt: null },
          });
          if (!open)
            await tx.gatewayIncident.create({
              data: { gatewayId: g.id, startedAt: g.lastSeenAt },
            });
          // Une passerelle découverte déjà hors ligne n'est pas une nouvelle panne.
          if (prev?.state === 'ONLINE')
            out.push({
              kind: 'offline',
              gateway: g,
              text: offlineText(g, g.lastSeenAt),
            });
        } else if (state === 'ONLINE' && prev?.state === 'OFFLINE') {
          const open = await tx.gatewayIncident.findFirst({
            where: { gatewayId: g.id, endedAt: null },
          });
          if (open) {
            await tx.gatewayIncident.update({
              where: { id: open.id },
              data: { endedAt: now },
            });
            out.push({
              kind: 'online',
              gateway: g,
              text: backOnlineText(g, now.getTime() - open.startedAt.getTime()),
            });
          }
        }
      }

      // Passerelles supprimées du serveur réseau.
      const ids = new Set(list.map((g) => g.id));
      const gone = [...known.keys()].filter((id) => !ids.has(id));
      if (gone.length)
        await tx.gateway.deleteMany({ where: { id: { in: gone } } });
      return out;
    });

    this.lastSync = { at: now, error: null };
    if (!events) return { skipped: 'locked', ...empty };
    for (const e of events) {
      this.logger.warn(e.text);
      void this.notify(e);
    }
    return {
      gateways: list.length,
      wentOffline: events.filter((e) => e.kind === 'offline').length,
      backOnline: events.filter((e) => e.kind === 'online').length,
    };
  }

  /** Prévient l'astreinte réseau (NETWORK_ALERT_SMS_TO, NETWORK_ALERT_EMAIL_TO). */
  private async notify(e: StateEvent) {
    const subject =
      e.kind === 'offline'
        ? `SinusIoT : passerelle ${e.gateway.name} hors ligne`
        : `SinusIoT : passerelle ${e.gateway.name} de nouveau en ligne`;
    const jobs = [
      ...csv(process.env.NETWORK_ALERT_SMS_TO).map(
        (to) => () => this.sms.send(to, e.text),
      ),
      ...csv(process.env.NETWORK_ALERT_EMAIL_TO).map(
        (to) => () => this.email.send(to, subject, e.text),
      ),
    ];
    const results = await Promise.allSettled(jobs.map((job) => job()));
    for (const r of results)
      if (r.status === 'rejected')
        this.logger.error(`notification réseau en échec : ${String(r.reason)}`);
  }

  /** Liste des passerelles avec leurs chiffres des dernières 24 h. */
  async list() {
    const [gateways, radio, openIncidents] = await Promise.all([
      this.prisma.gateway.findMany({ orderBy: { name: 'asc' } }),
      this.radioByGateway(periodStart('24h')),
      this.prisma.gatewayIncident.findMany({ where: { endedAt: null } }),
    ]);
    const byId = new Map(radio.map((r) => [r.id, r]));
    const count = (s: GatewayState) =>
      gateways.filter((g) => g.state === s).length;
    return {
      supervision: {
        enabled: this.source.enabled,
        offlineAfterSeconds: offlineAfterMs() / 1000,
        lastSyncAt: this.lastSync?.at ?? null,
        lastError: this.lastSync?.error ?? null,
      },
      summary: {
        total: gateways.length,
        online: count('ONLINE'),
        offline: count('OFFLINE'),
        neverSeen: count('NEVER_SEEN'),
        openIncidents: openIncidents.length,
        frames24h: radio.reduce((n, r) => n + r.frames, 0),
      },
      gateways: gateways.map((g) => this.withStats(g, byId.get(g.id))),
    };
  }

  async get(id: string) {
    const gateway = await this.prisma.gateway.findUnique({
      where: { id: id.toLowerCase() },
      include: { incidents: { orderBy: { startedAt: 'desc' }, take: 20 } },
    });
    if (!gateway) throw new NotFoundException('passerelle introuvable');
    const [radio] = await this.radioByGateway(periodStart('24h'), gateway.id);
    const { incidents, ...g } = gateway;
    return { ...this.withStats(g, radio), incidents };
  }

  private withStats(g: Gateway, r?: RadioRow) {
    return {
      ...g,
      last24h: {
        frames: r?.frames ?? 0,
        devices: r?.devices ?? 0,
        rssi: r?.rssi ?? null,
        snr: r?.snr ?? null,
      },
    };
  }

  /** Trames reçues par passerelle depuis `from`, d'après les métadonnées LoRaWAN stockées. */
  private async radioByGateway(from: Date, id?: string): Promise<RadioRow[]> {
    const rows = await this.prisma.$queryRaw<
      Array<{
        id: string;
        frames: number;
        devices: number;
        rssi: number | null;
        snr: number | null;
      }>
    >`
      SELECT lower(g->>'gatewayId') AS id,
        count(*)::int AS frames,
        count(DISTINCT u.device_id)::int AS devices,
        avg((g->>'rssi')::float8) AS rssi,
        avg((g->>'snr')::float8) AS snr
      FROM uplinks u
      CROSS JOIN LATERAL jsonb_array_elements(u.transport->'gateways') g
      WHERE u.protocol = 'lorawan' AND u.time >= ${from}
        AND (${id ?? null}::text IS NULL OR lower(g->>'gatewayId') = ${id ?? null}::text)
      GROUP BY 1
    `;
    const round = (v: number | null) =>
      v === null ? null : Math.round(v * 10) / 10;
    return rows.map((r) => ({ ...r, rssi: round(r.rssi), snr: round(r.snr) }));
  }

  /** Qualité radio : répartition des facteurs d'étalement, niveaux de signal, objets les moins bien reçus. */
  async radio(id: string, period: Period) {
    const gatewayId = await this.assertGateway(id);
    const from = periodStart(period);
    const [signal] = await this.prisma.$queryRaw<
      Array<{
        frames: number;
        rssiP10: number | null;
        rssiP50: number | null;
        rssiP90: number | null;
        snrP10: number | null;
        snrP50: number | null;
        snrP90: number | null;
      }>
    >`
      SELECT count(*)::int AS frames,
        percentile_cont(0.1) WITHIN GROUP (ORDER BY (g->>'rssi')::float8) AS "rssiP10",
        percentile_cont(0.5) WITHIN GROUP (ORDER BY (g->>'rssi')::float8) AS "rssiP50",
        percentile_cont(0.9) WITHIN GROUP (ORDER BY (g->>'rssi')::float8) AS "rssiP90",
        percentile_cont(0.1) WITHIN GROUP (ORDER BY (g->>'snr')::float8) AS "snrP10",
        percentile_cont(0.5) WITHIN GROUP (ORDER BY (g->>'snr')::float8) AS "snrP50",
        percentile_cont(0.9) WITHIN GROUP (ORDER BY (g->>'snr')::float8) AS "snrP90"
      FROM uplinks u
      CROSS JOIN LATERAL jsonb_array_elements(u.transport->'gateways') g
      WHERE u.protocol = 'lorawan' AND u.time >= ${from}
        AND lower(g->>'gatewayId') = ${gatewayId}
    `;
    const sf = await this.prisma.$queryRaw<
      Array<{ spreadingFactor: number | null; frames: number }>
    >`
      SELECT (u.transport->>'spreadingFactor')::int AS "spreadingFactor", count(*)::int AS frames
      FROM uplinks u
      CROSS JOIN LATERAL jsonb_array_elements(u.transport->'gateways') g
      WHERE u.protocol = 'lorawan' AND u.time >= ${from}
        AND lower(g->>'gatewayId') = ${gatewayId}
      GROUP BY 1 ORDER BY 1 NULLS LAST
    `;
    const devices = await this.prisma.$queryRaw<
      Array<{
        deviceId: string;
        name: string;
        tenantId: string;
        tenantName: string;
        frames: number;
        rssi: number | null;
        snr: number | null;
      }>
    >`
      SELECT d.id AS "deviceId", d.name, d.tenant_id AS "tenantId", t.name AS "tenantName",
        count(*)::int AS frames,
        avg((g->>'rssi')::float8) AS rssi, avg((g->>'snr')::float8) AS snr
      FROM uplinks u
      CROSS JOIN LATERAL jsonb_array_elements(u.transport->'gateways') g
      JOIN devices d ON d.id = u.device_id
      JOIN tenants t ON t.id = d.tenant_id
      WHERE u.protocol = 'lorawan' AND u.time >= ${from}
        AND lower(g->>'gatewayId') = ${gatewayId}
      GROUP BY d.id, t.name
      ORDER BY avg((g->>'snr')::float8) ASC NULLS LAST
      LIMIT 50
    `;
    const r1 = (v: number | null) =>
      v === null ? null : Math.round(v * 10) / 10;
    return {
      gatewayId,
      period,
      frames: signal.frames,
      rssi: {
        p10: r1(signal.rssiP10),
        p50: r1(signal.rssiP50),
        p90: r1(signal.rssiP90),
      },
      snr: {
        p10: r1(signal.snrP10),
        p50: r1(signal.snrP50),
        p90: r1(signal.snrP90),
      },
      spreadingFactors: sf,
      devices: devices.map((d) => ({ ...d, rssi: r1(d.rssi), snr: r1(d.snr) })),
    };
  }

  /**
   * Trafic de la passerelle. Depuis le serveur réseau quand il est joignable
   * (toutes les trames, y compris celles d'objets hors SinusIoT), sinon
   * d'après les trames stockées par SinusIoT.
   */
  async traffic(id: string, period: Period) {
    const gatewayId = await this.assertGateway(id);
    const to = new Date();
    const from = periodStart(period, to.getTime());
    const bucket = period === '24h' ? 'hour' : 'day';
    if (this.source.enabled) {
      try {
        const points = await this.source.traffic(gatewayId, from, to, bucket);
        return { gatewayId, period, bucket, source: 'network-server', points };
      } catch (err) {
        this.logger.warn(
          `trafic ChirpStack indisponible pour ${gatewayId} : ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    const rows = await this.prisma.$queryRaw<Array<{ time: Date; rx: number }>>`
      SELECT date_trunc(${bucket}, u.time) AS time, count(*)::int AS rx
      FROM uplinks u
      CROSS JOIN LATERAL jsonb_array_elements(u.transport->'gateways') g
      WHERE u.protocol = 'lorawan' AND u.time >= ${from}
        AND lower(g->>'gatewayId') = ${gatewayId}
      GROUP BY 1 ORDER BY 1
    `;
    return {
      gatewayId,
      period,
      bucket,
      source: 'sinusiot',
      points: rows.map((r) => ({ time: r.time, rx: r.rx, tx: null })),
    };
  }

  async incidents(open: boolean) {
    return this.prisma.gatewayIncident.findMany({
      where: open ? { endedAt: null } : {},
      include: { gateway: { select: { name: true, state: true } } },
      orderBy: { startedAt: 'desc' },
      take: 100,
    });
  }

  // --- Gestion des passerelles (opérateur) ---

  /** Crée la passerelle dans le serveur réseau, puis synchronise. */
  async createGateway(g: GatewayInput) {
    const id = g.id.toLowerCase();
    if (await this.prisma.gateway.findUnique({ where: { id } }))
      throw new ConflictException(`la passerelle ${id} existe déjà`);
    await this.remote(() => this.source.create({ ...g, id }));
    await this.sync();
    return this.get(id);
  }

  async updateGateway(id: string, g: Partial<Omit<GatewayInput, 'id'>>) {
    const cur = await this.prisma.gateway.findUnique({
      where: { id: id.toLowerCase() },
    });
    if (!cur) throw new NotFoundException('passerelle introuvable');
    const next = {
      id: cur.id,
      name: g.name ?? cur.name,
      description:
        g.description !== undefined ? g.description : cur.description,
      latitude: g.latitude !== undefined ? g.latitude : cur.latitude,
      longitude: g.longitude !== undefined ? g.longitude : cur.longitude,
      altitude: g.altitude,
    };
    await this.remote(() => this.source.update(next));
    await this.sync();
    return this.get(cur.id);
  }

  /** Supprime la passerelle du serveur réseau et de la supervision. */
  async deleteGateway(id: string) {
    const gwId = await this.assertGateway(id);
    await this.remote(() => this.source.remove(gwId));
    await this.prisma.gateway.deleteMany({ where: { id: gwId } });
  }

  private async remote<T>(fn: () => Promise<T>): Promise<T> {
    if (!this.source.enabled)
      throw new ConflictException('aucun serveur réseau par défaut');
    try {
      return await fn();
    } catch (e) {
      if (e instanceof HttpException) throw e;
      throw new BadGatewayError((e as Error).message);
    }
  }

  private async assertGateway(id: string): Promise<string> {
    const gw = await this.prisma.gateway.findUnique({
      where: { id: id.toLowerCase() },
      select: { id: true },
    });
    if (!gw) throw new NotFoundException('passerelle introuvable');
    return gw.id;
  }
}
