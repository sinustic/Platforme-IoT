import { Injectable, NotFoundException } from '@nestjs/common';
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
    const bucket = bucketSeconds(from, to, query.points);
    const rows = await this.prisma.$queryRaw<
      Array<{
        time: Date;
        avg: number;
        min: number;
        max: number;
        count: bigint;
      }>
    >`
      SELECT time_bucket(make_interval(secs => ${bucket}), time) AS time,
        avg(value_num) AS avg, min(value_num) AS min, max(value_num) AS max, count(*) AS count
      FROM measurements
      WHERE device_id = ${deviceId}::uuid AND name = ${query.name}
        AND value_num IS NOT NULL AND time >= ${from} AND time <= ${to}
      GROUP BY 1
      ORDER BY 1
    `;
    return {
      name: query.name,
      from,
      to,
      bucketSeconds: bucket,
      points: rows.map((r) => ({
        time: r.time,
        avg: r.avg,
        min: r.min,
        max: r.max,
        count: Number(r.count),
      })),
    };
  }

  /** Dernière valeur de chaque grandeur de l'objet. */
  async latest(deviceId: string) {
    await this.assertDevice(deviceId);
    const rows = await this.prisma.$queryRaw<
      Array<StoredValue & { time: Date; name: string }>
    >`
      SELECT DISTINCT ON (name)
        name, time, value_num AS "valueNum", value_text AS "valueText", value_bool AS "valueBool"
      FROM measurements
      WHERE device_id = ${deviceId}::uuid
      ORDER BY name, time DESC
    `;
    return rows.map((r) => ({
      time: r.time,
      name: r.name,
      value: fromStoredValue(r),
    }));
  }
}
