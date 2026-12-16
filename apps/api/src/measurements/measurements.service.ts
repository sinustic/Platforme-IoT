import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { fromStoredValue, type StoredValue } from './measurement-values.js';
import { MeasurementsQuery, SeriesQuery } from './measurements.query.js';

const DEFAULT_POINTS = 300;
/** Intervalle minimal d'agrégation, en secondes. */
const MIN_BUCKET_S = 60;

/** Largeur d'intervalle (s) pour obtenir environ `points` points entre from et to. */
export function bucketSeconds(
  from: Date,
  to: Date,
  points = DEFAULT_POINTS,
): number {
  const span = Math.max(0, (to.getTime() - from.getTime()) / 1000);
  return Math.max(MIN_BUCKET_S, Math.ceil(span / points));
}

const HOUR_S = 3600;
const DAY_S = 86400;

export type SeriesSource = 'raw' | 'hourly' | 'daily';

/**
 * Choisit la table à lire selon la largeur d'intervalle : données brutes
 * sous l'heure, agrégat horaire sous le jour, agrégat journalier au-delà.
 * L'intervalle est arrondi à un multiple de l'agrégat pour ne jamais couper
 * une heure ou un jour en deux.
 */
export function seriesPlan(bucket: number): {
  source: SeriesSource;
  bucketSeconds: number;
} {
  if (bucket >= DAY_S) {
    return {
      source: 'daily',
      bucketSeconds: Math.ceil(bucket / DAY_S) * DAY_S,
    };
  }
  if (bucket >= HOUR_S) {
    return {
      source: 'hourly',
      bucketSeconds: Math.ceil(bucket / HOUR_S) * HOUR_S,
    };
  }
  return { source: 'raw', bucketSeconds: bucket };
}

type SeriesRow = {
  time: Date;
  avg: number;
  min: number;
  max: number;
  count: bigint;
};

const DEFAULT_LIMIT = 500;

@Injectable()
export class MeasurementsService {
  constructor(private readonly prisma: PrismaService) {}

  private async assertDevice(deviceId: string) {
    const device = await this.prisma.device.findUnique({
      where: { id: deviceId },
    });
    if (!device) throw new NotFoundException('objet introuvable');
  }

  /** Mesures d'un objet, les plus récentes d'abord. */
  async list(deviceId: string, query: MeasurementsQuery) {
    await this.assertDevice(deviceId);
    const rows = await this.prisma.measurement.findMany({
      where: {
        deviceId,
        name: query.name,
        time: {
          gte: query.from ? new Date(query.from) : undefined,
          lte: query.to ? new Date(query.to) : undefined,
        },
      },
      orderBy: { time: 'desc' },
      take: query.limit ?? DEFAULT_LIMIT,
    });
    return rows.map((r) => ({
      time: r.time,
      name: r.name,
      value: fromStoredValue(r),
    }));
  }

  /**
   * Série agrégée d'une grandeur numérique (moyenne, min, max par intervalle),
   * calculée par TimescaleDB : de quoi tracer une courbe sur des mois de données.
   */
  async series(deviceId: string, query: SeriesQuery) {
    await this.assertDevice(deviceId);
    const from = new Date(query.from);
    const to = query.to ? new Date(query.to) : new Date();
    const plan = seriesPlan(bucketSeconds(from, to, query.points));
    const bucket = plan.bucketSeconds;
    let rows: SeriesRow[];
    if (plan.source === 'raw') {
      rows = await this.prisma.$queryRaw<SeriesRow[]>`
        SELECT time_bucket(make_interval(secs => ${bucket}), time) AS time,
          avg(value_num) AS avg, min(value_num) AS min, max(value_num) AS max, count(*) AS count
        FROM measurements
        WHERE device_id = ${deviceId}::uuid AND name = ${query.name}
          AND value_num IS NOT NULL AND time >= ${from} AND time <= ${to}
        GROUP BY 1
        ORDER BY 1
      `;
    } else {
      // Agrégats continus : la moyenne est recalculée par somme / nombre. Les
      // tranches couvrent des heures (ou jours) entières commencées avant `to`.
      const view = Prisma.raw(
        plan.source === 'daily' ? 'measurements_daily' : 'measurements_hourly',
      );
      rows = await this.prisma.$queryRaw<SeriesRow[]>`
        SELECT time_bucket(make_interval(secs => ${bucket}), bucket) AS time,
          sum(num_sum) / sum(num_count) AS avg, min(num_min) AS min, max(num_max) AS max,
          sum(num_count)::bigint AS count
        FROM ${view}
        WHERE device_id = ${deviceId}::uuid AND name = ${query.name}
          AND num_count > 0 AND bucket >= time_bucket(make_interval(secs => ${bucket}), ${from}::timestamptz)
          AND bucket < ${to}
        GROUP BY 1
        ORDER BY 1
      `;
    }
    return {
      name: query.name,
      from,
      to,
      bucketSeconds: bucket,
      source: plan.source,
      points: rows.map((r) => ({
        time: r.time,
        avg: r.avg,
        min: r.min,
        max: r.max,
        count: Number(r.count),
      })),
    };
  }

  /**
   * Dernière valeur de chaque grandeur de l'objet. Les noms sont énumérés en
   * sautant d'une grandeur à la suivante dans l'index (objet, grandeur, date),
   * puis chaque valeur est lue par ce même index : quelques dizaines d'accès,
   * même avec des années de mesures compressées.
   */
  async latest(deviceId: string) {
    await this.assertDevice(deviceId);
    const rows = await this.prisma.$queryRaw<
      Array<StoredValue & { time: Date; name: string }>
    >`
      WITH RECURSIVE names AS (
        SELECT min(name) AS name FROM measurements WHERE device_id = ${deviceId}::uuid
        UNION ALL
        SELECT (
          SELECT min(name) FROM measurements
          WHERE device_id = ${deviceId}::uuid AND name > names.name
        )
        FROM names WHERE names.name IS NOT NULL
      )
      SELECT n.name, m.time,
        m.value_num AS "valueNum", m.value_text AS "valueText", m.value_bool AS "valueBool"
      FROM names n
      CROSS JOIN LATERAL (
        SELECT time, value_num, value_text, value_bool
        FROM measurements
        WHERE device_id = ${deviceId}::uuid AND name = n.name
        ORDER BY time DESC
        LIMIT 1
      ) m
      ORDER BY n.name
    `;
    return rows.map((r) => ({
      time: r.time,
      name: r.name,
      value: fromStoredValue(r),
    }));
  }
}
