import { Injectable } from '@nestjs/common';
import { once } from 'node:events';
import type { Response } from 'express';
import { Prisma } from '../generated/prisma/client.js';
import {
  csvLine,
  csvText,
  csvValue,
  type CsvDialect,
} from '../measurements/csv.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  cellBounds,
  LAT_NAME,
  LON_NAME,
  latStep,
  M_PER_DEG,
  type CellSize,
} from './grid.js';

export const COVERAGE_PERIODS = {
  '24h': 1,
  '7d': 7,
  '30d': 30,
  '90d': 90,
} as const;
export type CoveragePeriod = keyof typeof COVERAGE_PERIODS;

export interface CoverageFilter {
  period: CoveragePeriod;
  /** Limite aux objets d'un espace (vue d'un espace). */
  tenantId?: string;
  /** Un seul mappeur. */
  deviceId?: string;
  /** Une seule passerelle : la couverture qu'elle offre seule. */
  gatewayId?: string;
}

/** Au-delà, la carte serait illisible et la réponse trop lourde. */
const MAX_CELLS = 20_000;
/** Lignes d'un export de points (une par réception). */
const MAX_EXPORT_ROWS = 500_000;

const r1 = (v: number | null) => (v === null ? null : Math.round(v * 10) / 10);

/**
 * Carte de couverture du réseau à partir des trames d'objets qui donnent
 * leur position GPS (mappeurs de champ, traceurs). Chaque trame reçue
 * devient un point de mesure : position de l'objet, et RSSI/SNR de chaque
 * passerelle qui l'a entendue. Les points sont regroupés par mailles.
 */
@Injectable()
export class CoverageService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Réceptions géolocalisées : une ligne par (trame, passerelle). La
   * position vient de deux grandeurs de la même trame qui partagent leur
   * préfixe (`latitude`/`longitude`, `gps.lat`/`gps.lon`…).
   */
  private receptions(f: CoverageFilter, now: Date) {
    const from = new Date(
      now.getTime() - COVERAGE_PERIODS[f.period] * 86_400_000,
    );
    const tenantId = f.tenantId ?? null;
    const deviceId = f.deviceId ?? null;
    const gatewayId = f.gatewayId?.toLowerCase() ?? null;
    return Prisma.sql`
      SELECT u.time, u.device_id, p.lat, p.lon,
        lower(g->>'gatewayId') AS gw,
        (g->>'rssi')::float8 AS rssi,
        (g->>'snr')::float8 AS snr,
        (u.transport->>'spreadingFactor')::int AS sf,
        (u.transport->>'frequencyHz')::bigint AS freq
      FROM uplinks u
      JOIN devices d ON d.id = u.device_id
      CROSS JOIN LATERAL (
        SELECT a.value_num AS lat, b.value_num AS lon
        FROM measurements a
        JOIN measurements b ON b.device_id = a.device_id AND b.time = a.time
          AND b.name ~ ${LON_NAME}
          AND regexp_replace(b.name, '(longitude|lon|lng)$', '')
            = regexp_replace(a.name, '(latitude|lat)$', '')
        WHERE a.device_id = u.device_id AND a.time = u.time
          AND a.name ~ ${LAT_NAME}
          AND a.value_num IS NOT NULL AND b.value_num IS NOT NULL
        ORDER BY a.name
        LIMIT 1
      ) p
      CROSS JOIN LATERAL jsonb_array_elements(u.transport->'gateways') g
      WHERE u.protocol = 'lorawan' AND u.time >= ${from} AND u.time <= ${now}
        AND p.lat BETWEEN -90 AND 90 AND p.lon BETWEEN -180 AND 180
        AND NOT (p.lat = 0 AND p.lon = 0)
        AND (${tenantId}::uuid IS NULL OR d.tenant_id = ${tenantId}::uuid)
        AND (${deviceId}::uuid IS NULL OR u.device_id = ${deviceId}::uuid)
        AND (${gatewayId}::text IS NULL OR lower(g->>'gatewayId') = ${gatewayId}::text)
    `;
  }

  async map(f: CoverageFilter, cellSizeM: CellSize, now = new Date()) {
    const step = latStep(cellSizeM);
    const rx = this.receptions(f, now);
    // Mêmes formules que grid.ts : rangée en latitude, colonne corrigée par cos(lat).
    const cells = await this.prisma.$queryRaw<
      Array<{
        row: number;
        col: number;
        samples: number;
        gateways: number;
        rssiBest: number | null;
        rssiMedian: number | null;
        snrBest: number | null;
        snrMedian: number | null;
        lastAt: Date;
        bestGateway: string | null;
      }>
    >`
      WITH rx AS (${rx}),
      cell_rx AS (
        SELECT rx.*, floor(lat / ${step}::float8)::int AS row
        FROM rx
      ),
      located AS (
        SELECT c.*, floor(lon / (${step}::float8
          / greatest(cos(radians((c.row + 0.5) * ${step}::float8)), 0.01)))::int AS col
        FROM cell_rx c
      ),
      -- Une trame : sa meilleure réception, toutes passerelles confondues.
      frames AS (
        SELECT row, col, time, device_id, max(rssi) AS rssi, max(snr) AS snr
        FROM located GROUP BY 1, 2, 3, 4
      ),
      stats AS (
        SELECT row, col, count(*)::int AS samples,
          max(rssi) AS "rssiBest",
          percentile_cont(0.5) WITHIN GROUP (ORDER BY rssi) AS "rssiMedian",
          max(snr) AS "snrBest",
          percentile_cont(0.5) WITHIN GROUP (ORDER BY snr) AS "snrMedian",
          max(time) AS "lastAt"
        FROM frames GROUP BY 1, 2
      ),
      per_gw AS (
        SELECT row, col, gw, avg(rssi) AS rssi FROM located GROUP BY 1, 2, 3
      ),
      gws AS (
        SELECT DISTINCT ON (row, col) row, col,
          count(*) OVER (PARTITION BY row, col)::int AS gateways,
          gw AS "bestGateway"
        FROM per_gw
        ORDER BY row, col, rssi DESC NULLS LAST
      )
      SELECT s.*, g.gateways, g."bestGateway"
      FROM stats s JOIN gws g USING (row, col)
      ORDER BY s.samples DESC
      LIMIT ${MAX_CELLS + 1}
    `;

    const mappers = await this.prisma.$queryRaw<
      Array<{
        deviceId: string;
        name: string;
        tenantId: string;
        tenantName: string;
        samples: number;
        lastAt: Date;
      }>
    >`
      WITH rx AS (${rx})
      SELECT d.id AS "deviceId", d.name, t.id AS "tenantId", t.name AS "tenantName",
        count(DISTINCT rx.time)::int AS samples, max(rx.time) AS "lastAt"
      FROM rx JOIN devices d ON d.id = rx.device_id JOIN tenants t ON t.id = d.tenant_id
      GROUP BY d.id, t.id
      ORDER BY max(rx.time) DESC
    `;

    const gateways = await this.prisma.$queryRaw<
      Array<{
        id: string;
        name: string | null;
        latitude: number | null;
        longitude: number | null;
        samples: number;
        rssi: number | null;
        snr: number | null;
      }>
    >`
      WITH rx AS (${rx})
      SELECT rx.gw AS id, gw.name, gw.latitude, gw.longitude,
        count(*)::int AS samples, avg(rx.rssi) AS rssi, avg(rx.snr) AS snr
      FROM rx LEFT JOIN gateways gw ON gw.id = rx.gw
      GROUP BY rx.gw, gw.name, gw.latitude, gw.longitude
      ORDER BY count(*) DESC
    `;

    const truncated = cells.length > MAX_CELLS;
    const kept = truncated ? cells.slice(0, MAX_CELLS) : cells;
    const out = kept.map((c) => {
      const b = cellBounds(c, cellSizeM);
      return {
        row: c.row,
        col: c.col,
        bounds: b,
        center: {
          latitude: (b.south + b.north) / 2,
          longitude: (b.west + b.east) / 2,
        },
        samples: c.samples,
        gateways: c.gateways,
        bestGateway: c.bestGateway,
        rssi: { best: r1(c.rssiBest), median: r1(c.rssiMedian) },
        snr: { best: r1(c.snrBest), median: r1(c.snrMedian) },
        lastAt: c.lastAt,
      };
    });

    return {
      period: f.period,
      cellSizeM,
      to: now,
      from: new Date(now.getTime() - COVERAGE_PERIODS[f.period] * 86_400_000),
      summary: {
        samples: mappers.reduce((n, m) => n + m.samples, 0),
        cells: out.length,
        /** Surface couverte par les mailles, en km². */
        areaKm2: Math.round(out.length * (cellSizeM / 1000) ** 2 * 100) / 100,
        mappers: mappers.length,
        gateways: gateways.length,
        truncated,
      },
      mappers,
      gateways: gateways.map((g) => ({
        ...g,
        rssi: r1(g.rssi),
        snr: r1(g.snr),
      })),
      cells: out,
    };
  }

  /** Mailles en GeoJSON (une entité polygone par maille), pour un SIG. */
  async geojson(f: CoverageFilter, cellSizeM: CellSize, now = new Date()) {
    const m = await this.map(f, cellSizeM, now);
    return {
      type: 'FeatureCollection',
      metadata: {
        generator: 'SinusIoT',
        period: m.period,
        from: m.from,
        to: m.to,
        cellSizeM,
        metersPerDegree: M_PER_DEG,
      },
      features: m.cells.map((c) => {
        const { south: s, west: w, north: n, east: e } = c.bounds;
        return {
          type: 'Feature',
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [w, s],
                [e, s],
                [e, n],
                [w, n],
                [w, s],
              ],
            ],
          },
          properties: {
            samples: c.samples,
            gateways: c.gateways,
            best_gateway: c.bestGateway,
            rssi_best: c.rssi.best,
            rssi_median: c.rssi.median,
            snr_best: c.snr.best,
            snr_median: c.snr.median,
            last_at: c.lastAt,
          },
        };
      }),
    };
  }

  /** Points bruts en CSV : une ligne par trame et par passerelle qui l'a reçue. */
  async streamPointsCsv(
    res: Response,
    f: CoverageFilter,
    dialect: CsvDialect,
    filename: string,
    now = new Date(),
  ): Promise<void> {
    const rows = await this.prisma.$queryRaw<
      Array<{
        time: Date;
        deviceId: string;
        deviceName: string;
        lat: number;
        lon: number;
        gw: string;
        gatewayName: string | null;
        rssi: number | null;
        snr: number | null;
        sf: number | null;
        freq: bigint | null;
      }>
    >`
      WITH rx AS (${this.receptions(f, now)})
      SELECT rx.time, rx.device_id AS "deviceId", d.name AS "deviceName",
        rx.lat, rx.lon, rx.gw, gw.name AS "gatewayName",
        rx.rssi, rx.snr, rx.sf, rx.freq
      FROM rx JOIN devices d ON d.id = rx.device_id
      LEFT JOIN gateways gw ON gw.id = rx.gw
      ORDER BY rx.time, rx.device_id, rx.gw
      LIMIT ${MAX_EXPORT_ROWS}
    `;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${filename}_${f.period}.csv"`,
    );
    const write = async (chunk: string) => {
      if (!res.write(chunk)) await once(res, 'drain');
    };
    await write(
      (dialect === 'semicolon' ? '﻿' : '') +
        csvLine(
          [
            'time',
            'device_id',
            'device_name',
            'latitude',
            'longitude',
            'gateway_id',
            'gateway_name',
            'rssi',
            'snr',
            'spreading_factor',
            'frequency_hz',
          ],
          dialect,
        ),
    );
    let chunk = '';
    for (const r of rows) {
      if (res.destroyed) return;
      chunk += csvLine(
        [
          r.time.toISOString(),
          r.deviceId,
          csvText(r.deviceName, dialect),
          csvValue(r.lat, dialect),
          csvValue(r.lon, dialect),
          r.gw,
          r.gatewayName === null ? '' : csvText(r.gatewayName, dialect),
          csvValue(r.rssi, dialect),
          csvValue(r.snr, dialect),
          csvValue(r.sf, dialect),
          r.freq === null ? '' : String(r.freq),
        ],
        dialect,
      );
      if (chunk.length > 64_000) {
        await write(chunk);
        chunk = '';
      }
    }
    await write(chunk);
    res.end();
  }
}
