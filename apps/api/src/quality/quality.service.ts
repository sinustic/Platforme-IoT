import { Injectable, NotFoundException } from '@nestjs/common';
import { exportRange } from '../measurements/export.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  atLeast,
  atMost,
  availability,
  BATTERY_PERCENT,
  BATTERY_VOLTAGE,
  percentile,
  projectedAutonomyDays,
  ratio,
  targetsFromEnv,
  type BatteryTrend,
  type Targets,
  type Verdict,
} from './indicators.js';

export interface QualityRange {
  from?: string;
  to?: string;
  /** Silence au-delà duquel le fonctionnement est considéré comme interrompu. */
  gapMinutes?: number;
}

/** Au-delà de cet écart, un compteur de trames est considéré comme remis à zéro. */
const MAX_FCNT_JUMP = 16_384;
const DEFAULT_GAP_MINUTES = 60;

const round = (v: number | null, digits = 1) =>
  v === null || !Number.isFinite(v)
    ? v
    : Math.round(v * 10 ** digits) / 10 ** digits;

interface UplinkStatsRow {
  deviceId: string;
  frames: number;
  counted: number;
  duplicates: number;
  expected: number;
  firstAt: Date | null;
  lastAt: Date | null;
  longestGapSeconds: number | null;
  sfFrames: number;
  lowSfFrames: number;
  rssi: number | null;
  snr: number | null;
}

interface RunRow {
  deviceId: string;
  longestRunSeconds: number;
}

interface BatteryRow {
  deviceId: string;
  name: string;
  last: number;
  slopePerDay: number | null;
  spanDays: number;
}

export interface DeviceQuality {
  deviceId: string;
  name: string;
  source: string;
  frames: number;
  /** Trames distinctes reçues parmi celles qui portent un compteur. */
  received: number | null;
  /** Trames attendues d'après les compteurs de trames ; null sans compteur. */
  expected: number | null;
  deliveryRate: number | null;
  firstAt: string | null;
  lastAt: string | null;
  longestGapMinutes: number | null;
  /** Plus longue durée sans interruption (silence < gapMinutes), en jours. */
  continuousDays: number | null;
  lowSfShare: number | null;
  rssi: number | null;
  snr: number | null;
  battery:
    (BatteryTrend & { autonomyDays: number | null; stable: boolean }) | null;
  verdicts: {
    delivery: Verdict;
    lowSf: Verdict;
    autonomy: Verdict;
    continuous: Verdict;
  };
}

export interface AlertDelay {
  alertId: string;
  deviceId: string;
  deviceName: string;
  rule: string;
  measuredAt: string;
  smsAt: string;
  delaySeconds: number;
}

export interface GatewayQuality {
  id: string;
  name: string;
  state: string;
  availability: number | null;
  outages: number;
  downMinutes: number;
  verdict: Verdict;
}

/**
 * Indicateurs de qualité de service d'un espace ou du réseau : taux de
 * réception, continuité, facteurs d'étalement, autonomie projetée, délai
 * entre la mesure et le SMS d'alerte, disponibilité des passerelles.
 */
@Injectable()
export class QualityService {
  private readonly targets: Targets = targetsFromEnv();
  private readonly cutoffVolts =
    Number(process.env.QUALITY_BATTERY_CUTOFF_VOLTS) || 3.0;

  constructor(private readonly prisma: PrismaService) {}

  private range(q: QualityRange, now = new Date()) {
    const { from, to } = exportRange({ from: q.from, to: q.to }, now);
    return { from, to, gapMinutes: q.gapMinutes ?? DEFAULT_GAP_MINUTES };
  }

  async tenant(tenantId: string, q: QualityRange) {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { id: true, name: true },
    });
    if (!tenant) throw new NotFoundException('locataire introuvable');
    const { from, to, gapMinutes } = this.range(q);
    const scope = { tenantId };

    const [devices, uplinks, runs, batteries, delays, gatewayIds] =
      await Promise.all([
        this.prisma.device.findMany({
          where: { tenantId },
          select: { id: true, name: true, source: true },
          orderBy: { name: 'asc' },
        }),
        this.uplinkStats(scope, from, to),
        this.runs(scope, from, to, gapMinutes),
        this.batteries(tenantId, from, to),
        this.alertDelays(tenantId, from, to),
        this.gatewaysHeard(tenantId, from, to),
      ]);

    const byDevice = new Map(uplinks.map((u) => [u.deviceId, u]));
    const runByDevice = new Map(runs.map((r) => [r.deviceId, r]));
    const deviceRows = devices.map((d) =>
      this.deviceQuality(
        d,
        byDevice.get(d.id),
        runByDevice.get(d.id),
        this.pickBattery(batteries.filter((b) => b.deviceId === d.id)),
      ),
    );
    const gateways = await this.gatewayAvailability(from, to, gatewayIds);
    return {
      tenant,
      from: from.toISOString(),
      to: to.toISOString(),
      gapMinutes,
      targets: this.targets,
      summary: this.summary(deviceRows, delays, gateways),
      devices: deviceRows,
      alertDelays: delays.slice(-100),
      gateways,
    };
  }

  /** Vue réseau pour les opérateurs de la plateforme : toutes les passerelles. */
  async network(q: QualityRange) {
    const { from, to, gapMinutes } = this.range(q);
    const [uplinks, gateways, [ingest]] = await Promise.all([
      this.uplinkStats({}, from, to),
      this.gatewayAvailability(from, to),
      this.prisma.$queryRaw<Array<{ longestGapSeconds: number | null }>>`
        SELECT max(extract(epoch FROM time - prev))::float8 AS "longestGapSeconds"
        FROM (SELECT time, lag(time) OVER (ORDER BY time) AS prev
              FROM uplinks WHERE time >= ${from} AND time < ${to}) t
      `,
    ]);
    const sum = (k: keyof UplinkStatsRow) =>
      uplinks.reduce((n, u) => n + Number(u[k] ?? 0), 0);
    const delivery = ratio(sum('counted') - sum('duplicates'), sum('expected'));
    const lowSf = ratio(sum('lowSfFrames'), sum('sfFrames'));
    const avail = gateways
      .map((g) => g.availability)
      .filter((a): a is number => a !== null);
    const minAvail = avail.length ? Math.min(...avail) : null;
    return {
      from: from.toISOString(),
      to: to.toISOString(),
      gapMinutes,
      targets: this.targets,
      summary: {
        devices: uplinks.length,
        frames: sum('frames'),
        deliveryRate: delivery,
        lowSfShare: lowSf,
        gatewaysMinAvailability: minAvail,
        gatewaysMeanAvailability: avail.length
          ? ratio(
              avail.reduce((a, b) => a + b, 0),
              avail.length,
            )
          : null,
        /** Plus long silence de la collecte, tous objets confondus. */
        longestIngestGapMinutes: round(
          ingest?.longestGapSeconds == null
            ? null
            : ingest.longestGapSeconds / 60,
        ),
        verdicts: {
          delivery: atLeast(delivery, this.targets.deliveryRate),
          lowSf: atLeast(lowSf, this.targets.lowSfShare),
          availability: atLeast(minAvail, this.targets.gatewayAvailability),
        },
      },
      gateways,
    };
  }

  private deviceQuality(
    d: { id: string; name: string; source: string },
    u: UplinkStatsRow | undefined,
    run: RunRow | undefined,
    battery: BatteryTrend | null,
  ): DeviceQuality {
    const t = this.targets;
    const expected = u && u.expected > 0 ? u.expected : null;
    const delivery =
      u && expected ? ratio(u.counted - u.duplicates, expected) : null;
    const lowSf = u ? ratio(u.lowSfFrames, u.sfFrames) : null;
    const continuous = run ? round(run.longestRunSeconds / 86400, 2) : null;
    const autonomy = projectedAutonomyDays(battery, this.cutoffVolts);
    return {
      deviceId: d.id,
      name: d.name,
      source: d.source,
      frames: u?.frames ?? 0,
      received: u && expected ? u.counted - u.duplicates : null,
      expected,
      deliveryRate: delivery,
      firstAt: u?.firstAt?.toISOString() ?? null,
      lastAt: u?.lastAt?.toISOString() ?? null,
      longestGapMinutes:
        u?.longestGapSeconds == null ? null : round(u.longestGapSeconds / 60),
      continuousDays: continuous,
      lowSfShare: lowSf,
      rssi: round(u?.rssi ?? null),
      snr: round(u?.snr ?? null),
      battery: battery
        ? {
            ...battery,
            slopePerDay: round(battery.slopePerDay, 6) as number,
            spanDays: round(battery.spanDays, 2) as number,
            autonomyDays:
              autonomy === null || !Number.isFinite(autonomy)
                ? null
                : round(autonomy, 0),
            /** La batterie ne baisse pas sur la période (solaire, secteur). */
            stable: autonomy === Infinity,
          }
        : null,
      verdicts: {
        delivery: atLeast(delivery, t.deliveryRate),
        lowSf: atLeast(lowSf, t.lowSfShare),
        autonomy: atLeast(autonomy, t.autonomyDays),
        continuous: atLeast(continuous, t.continuousDays),
      },
    };
  }

  private summary(
    devices: DeviceQuality[],
    delays: AlertDelay[],
    gateways: GatewayQuality[],
  ) {
    const t = this.targets;
    const active = devices.filter((d) => d.frames > 0);
    const counted = active.filter((d) => d.deliveryRate !== null);
    const expected = counted.reduce((n, d) => n + (d.expected ?? 0), 0);
    const received = counted.reduce((n, d) => n + (d.received ?? 0), 0);
    const delivery = ratio(received, expected);
    const minOf = (xs: Array<number | null>) => {
      const v = xs.filter((x): x is number => x !== null);
      return v.length ? Math.min(...v) : null;
    };
    const sfFrames = active.filter((d) => d.lowSfShare !== null);
    const lowSf = sfFrames.length
      ? ratio(
          sfFrames.reduce((n, d) => n + (d.lowSfShare ?? 0) * d.frames, 0),
          sfFrames.reduce((n, d) => n + d.frames, 0),
        )
      : null;
    const seconds = delays.map((a) => a.delaySeconds);
    const p95 = percentile(seconds, 95);
    const maxDelay = seconds.length ? Math.max(...seconds) : null;
    const minAvail = minOf(gateways.map((g) => g.availability));
    const continuous = minOf(active.map((d) => d.continuousDays));
    const autonomy = minOf(active.map((d) => d.battery?.autonomyDays ?? null));
    return {
      devices: devices.length,
      activeDevices: active.length,
      deliveryRate: delivery,
      devicesMeetingDelivery: counted.filter(
        (d) => d.verdicts.delivery === 'ok',
      ).length,
      devicesWithFrameCounter: counted.length,
      lowSfShare: lowSf,
      continuousDaysMin: continuous,
      autonomyDaysMin: autonomy,
      alerts: {
        count: seconds.length,
        medianSeconds: round(percentile(seconds, 50), 0),
        p95Seconds: round(p95, 0),
        maxSeconds: round(maxDelay, 0),
        withinTarget: seconds.filter((s) => s <= t.alertDelaySeconds).length,
      },
      gatewaysMinAvailability: minAvail,
      verdicts: {
        delivery: atLeast(delivery, t.deliveryRate),
        lowSf: atLeast(lowSf, t.lowSfShare),
        alertDelay: atMost(maxDelay, t.alertDelaySeconds),
        availability: atLeast(minAvail, t.gatewayAvailability),
        continuous: atLeast(continuous, t.continuousDays),
        autonomy: atLeast(autonomy, t.autonomyDays),
      },
    };
  }

  /**
   * Trames par objet : reçues, attendues d'après le compteur de trames
   * (un saut de n compte n trames attendues, une remise à zéro en compte
   * une), plus long silence, facteurs d'étalement, meilleur signal médian.
   */
  private async uplinkStats(
    scope: { tenantId?: string },
    from: Date,
    to: Date,
  ): Promise<UplinkStatsRow[]> {
    const tenantId = scope.tenantId ?? null;
    const rows = await this.prisma.$queryRaw<UplinkStatsRow[]>`
      WITH u AS (
        SELECT u.device_id, u.time,
          CASE WHEN u.transport->>'fCnt' ~ '^[0-9]+$' THEN (u.transport->>'fCnt')::bigint END AS f,
          CASE WHEN u.transport->>'spreadingFactor' ~ '^[0-9]+$' THEN (u.transport->>'spreadingFactor')::int END AS sf,
          (SELECT max((g->>'rssi')::float8) FROM jsonb_array_elements(
             CASE WHEN jsonb_typeof(u.transport->'gateways') = 'array' THEN u.transport->'gateways' ELSE '[]'::jsonb END) g) AS rssi,
          (SELECT max((g->>'snr')::float8) FROM jsonb_array_elements(
             CASE WHEN jsonb_typeof(u.transport->'gateways') = 'array' THEN u.transport->'gateways' ELSE '[]'::jsonb END) g) AS snr
        FROM uplinks u
        JOIN devices d ON d.id = u.device_id
        WHERE u.time >= ${from} AND u.time < ${to}
          AND (${tenantId}::uuid IS NULL OR d.tenant_id = ${tenantId}::uuid)
      ), l AS (
        SELECT *,
          lag(f) OVER (PARTITION BY device_id ORDER BY time, f) AS pf,
          lag(time) OVER (PARTITION BY device_id ORDER BY time, f) AS pt
        FROM u
      )
      SELECT device_id AS "deviceId",
        count(*)::int AS frames,
        count(f)::int AS counted,
        count(*) FILTER (WHERE f IS NOT NULL AND f = pf)::int AS duplicates,
        coalesce(sum(CASE
          WHEN f IS NULL THEN 0
          WHEN pf IS NULL OR f < pf OR f - pf > ${MAX_FCNT_JUMP} THEN 1
          ELSE f - pf END), 0)::int AS expected,
        min(time) AS "firstAt", max(time) AS "lastAt",
        max(extract(epoch FROM time - pt))::float8 AS "longestGapSeconds",
        count(sf)::int AS "sfFrames",
        count(*) FILTER (WHERE sf BETWEEN 7 AND 9)::int AS "lowSfFrames",
        percentile_cont(0.5) WITHIN GROUP (ORDER BY rssi) AS rssi,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY snr) AS snr
      FROM l
      GROUP BY device_id
    `;
    return rows;
  }

  /** Plus longue période de réception sans silence supérieur à gapMinutes. */
  private async runs(
    scope: { tenantId?: string },
    from: Date,
    to: Date,
    gapMinutes: number,
  ): Promise<RunRow[]> {
    const tenantId = scope.tenantId ?? null;
    return this.prisma.$queryRaw<RunRow[]>`
      WITH l AS (
        SELECT u.device_id, u.time, lag(u.time) OVER (PARTITION BY u.device_id ORDER BY u.time) AS pt
        FROM uplinks u
        JOIN devices d ON d.id = u.device_id
        WHERE u.time >= ${from} AND u.time < ${to}
          AND (${tenantId}::uuid IS NULL OR d.tenant_id = ${tenantId}::uuid)
      ), s AS (
        SELECT device_id, time,
          sum(CASE WHEN pt IS NULL OR time - pt > make_interval(mins => ${gapMinutes}::int) THEN 1 ELSE 0 END)
            OVER (PARTITION BY device_id ORDER BY time) AS seg
        FROM l
      ), r AS (
        SELECT device_id, extract(epoch FROM max(time) - min(time))::float8 AS secs
        FROM s GROUP BY device_id, seg
      )
      SELECT device_id AS "deviceId", max(secs)::float8 AS "longestRunSeconds"
      FROM r GROUP BY device_id
    `;
  }

  /** Tendance des grandeurs de batterie reconnues, par régression linéaire. */
  private async batteries(
    tenantId: string,
    from: Date,
    to: Date,
  ): Promise<BatteryRow[]> {
    const names = [...BATTERY_PERCENT, ...BATTERY_VOLTAGE];
    return this.prisma.$queryRaw<BatteryRow[]>`
      SELECT m.device_id AS "deviceId", m.name,
        (array_agg(m.value_num ORDER BY m.time DESC))[1] AS last,
        (regr_slope(m.value_num, extract(epoch FROM m.time)) * 86400)::float8 AS "slopePerDay",
        (extract(epoch FROM max(m.time) - min(m.time)) / 86400)::float8 AS "spanDays"
      FROM measurements m
      JOIN devices d ON d.id = m.device_id
      WHERE d.tenant_id = ${tenantId}::uuid
        AND m.time >= ${from} AND m.time < ${to}
        AND m.name = ANY(${names}::text[])
        AND m.value_num IS NOT NULL
      GROUP BY 1, 2
    `;
  }

  private pickBattery(rows: BatteryRow[]): BatteryTrend | null {
    for (const name of [...BATTERY_PERCENT, ...BATTERY_VOLTAGE]) {
      const r = rows.find((x) => x.name === name);
      if (r)
        return {
          name,
          unit: BATTERY_PERCENT.includes(name) ? '%' : 'V',
          last: r.last,
          slopePerDay: r.slopePerDay ?? 0,
          spanDays: r.spanDays,
        };
    }
    return null;
  }

  /**
   * Délai entre la mesure qui a déclenché l'alerte et le premier SMS envoyé
   * avec succès, pour les alertes ouvertes sur la période.
   */
  private async alertDelays(
    tenantId: string,
    from: Date,
    to: Date,
  ): Promise<AlertDelay[]> {
    const rows = await this.prisma.$queryRaw<
      Array<{
        alertId: string;
        deviceId: string;
        deviceName: string;
        rule: string;
        openedAt: Date;
        smsAt: Date;
        measuredAt: Date | null;
      }>
    >`
      SELECT a.id AS "alertId", a.device_id AS "deviceId", d.name AS "deviceName",
        r.name AS rule, a.opened_at AS "openedAt", s.sms_at AS "smsAt",
        (SELECT max(m.time) FROM measurements m
          WHERE m.device_id = a.device_id AND m.name = r.measurement
            AND m.time <= a.opened_at AND m.time > a.opened_at - interval '1 day') AS "measuredAt"
      FROM alerts a
      JOIN alert_rules r ON r.id = a.rule_id
      JOIN devices d ON d.id = a.device_id
      CROSS JOIN LATERAL (
        SELECT min(n.sent_at) AS sms_at FROM notifications n
        WHERE n.alert_id = a.id AND n.channel = 'SMS' AND n.ok AND n.event = 'opened'
          AND n.sent_at >= a.opened_at
      ) s
      WHERE a.tenant_id = ${tenantId}::uuid
        AND a.opened_at >= ${from} AND a.opened_at < ${to}
        AND r.measurement IS NOT NULL
        AND s.sms_at IS NOT NULL
      ORDER BY a.opened_at
    `;
    return rows.map((r) => {
      const measuredAt = r.measuredAt ?? r.openedAt;
      return {
        alertId: r.alertId,
        deviceId: r.deviceId,
        deviceName: r.deviceName,
        rule: r.rule,
        measuredAt: measuredAt.toISOString(),
        smsAt: r.smsAt.toISOString(),
        delaySeconds: Math.max(
          0,
          Math.round((r.smsAt.getTime() - measuredAt.getTime()) / 1000),
        ),
      };
    });
  }

  /** Passerelles qui ont relayé au moins une trame des objets de l'espace. */
  private async gatewaysHeard(
    tenantId: string,
    from: Date,
    to: Date,
  ): Promise<string[]> {
    const rows = await this.prisma.$queryRaw<Array<{ id: string }>>`
      SELECT DISTINCT lower(g->>'gatewayId') AS id
      FROM uplinks u
      JOIN devices d ON d.id = u.device_id
      CROSS JOIN LATERAL jsonb_array_elements(
        CASE WHEN jsonb_typeof(u.transport->'gateways') = 'array' THEN u.transport->'gateways' ELSE '[]'::jsonb END) g
      WHERE d.tenant_id = ${tenantId}::uuid AND u.time >= ${from} AND u.time < ${to}
    `;
    return rows.map((r) => r.id).filter(Boolean);
  }

  /**
   * Disponibilité des passerelles d'après leurs périodes hors ligne. La
   * période commence à l'ajout de la passerelle si elle est plus récente.
   */
  private async gatewayAvailability(
    from: Date,
    to: Date,
    ids?: string[],
  ): Promise<GatewayQuality[]> {
    const gateways = await this.prisma.gateway.findMany({
      where: ids ? { id: { in: ids } } : undefined,
      orderBy: { name: 'asc' },
      include: {
        incidents: {
          where: {
            startedAt: { lt: to },
            OR: [{ endedAt: null }, { endedAt: { gt: from } }],
          },
        },
      },
    });
    return gateways.map((g) => {
      const start = new Date(Math.max(from.getTime(), g.createdAt.getTime()));
      const outages = g.incidents.map((i) => ({
        start: i.startedAt,
        end: i.endedAt,
      }));
      // Jamais vue : pas de disponibilité mesurable.
      const a =
        g.state === 'NEVER_SEEN' && !g.lastSeenAt
          ? null
          : availability(outages, start, to);
      const span = to.getTime() - start.getTime();
      return {
        id: g.id,
        name: g.name,
        state: g.state,
        availability: a === null ? null : ratio(Math.round(a * 1e6), 1e6),
        outages: outages.length,
        downMinutes:
          a === null || span <= 0 ? 0 : Math.round(((1 - a) * span) / 60_000),
        verdict: atLeast(a, this.targets.gatewayAvailability),
      };
    });
  }
}
