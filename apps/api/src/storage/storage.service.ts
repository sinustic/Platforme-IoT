import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  jobLastRunFailed,
  storageBytes,
  storageChunks,
  storageCompressionRatio,
  storageRows,
} from '../metrics/metrics.js';
import {
  LATE_DATA_DAYS,
  RETENTION_TABLES,
  retentionDays,
  type RetentionTable,
} from './retention.js';

/** Tables de séries temporelles suivies (hypertables et agrégats continus). */
const TABLES = [
  'measurements',
  'uplinks',
  'measurements_hourly',
  'measurements_daily',
] as const;
type Table = (typeof TABLES)[number];
const COMPRESSED = new Set<Table>(['measurements', 'uplinks']);

const GAUGES_TTL_MS = 60_000;

export interface TableStats {
  table: Table;
  totalBytes: number;
  rowsEstimate: number;
  chunks: { total: number; compressed: number };
  /** Taille avant / après compression des morceaux compressés (null si aucun). */
  compressionRatio: number | null;
  retentionDays: number | null;
}

export interface JobStats {
  jobId: number;
  kind: string;
  table: string;
  lastRunStatus: string | null;
  lastSuccess: Date | null;
  nextStart: Date | null;
  totalFailures: number;
}

/**
 * Stockage des séries temporelles : applique la durée de conservation
 * configurée et fournit l'état (taille, compression, tâches) à la supervision.
 */
@Injectable()
export class StorageService implements OnApplicationBootstrap {
  private readonly logger = new Logger(StorageService.name);
  private gaugesAt = 0;

  constructor(private readonly prisma: PrismaService) {}

  async onApplicationBootstrap() {
    // Lit toute la configuration d'abord : une valeur invalide arrête le démarrage.
    const wanted = (Object.keys(RETENTION_TABLES) as RetentionTable[]).map(
      (table) => ({ table, days: retentionDays(table) }),
    );
    for (const { table, days } of wanted)
      await this.applyRetention(table, days);
  }

  /** Remplace la politique de rétention d'une table (0 : aucune). */
  async applyRetention(table: RetentionTable, days: number) {
    await this.prisma.$executeRawUnsafe(
      `SELECT remove_retention_policy('${table}', if_exists => true)`,
    );
    if (days > 0) {
      await this.prisma.$executeRawUnsafe(
        `SELECT add_retention_policy('${table}', make_interval(days => ${days}))`,
      );
    }
    this.logger.log(
      `rétention ${RETENTION_TABLES[table].label} : ${days > 0 ? `${days} jours` : 'sans limite'}`,
    );
  }

  /**
   * Les politiques TimescaleDB ne recalculent que les 3 derniers jours
   * (horaire) et les 7 derniers (journalier). Chaque nuit, on reprend les
   * 30 derniers jours pour intégrer les mesures arrivées en retard (objets
   * qui vident leur mémoire, imports). Seules les heures modifiées sont
   * recalculées : le coût est négligeable quand rien n'a changé.
   */
  @Cron('0 30 2 * * *', { name: 'storage-late-data' })
  async refreshLateData() {
    try {
      for (const view of ['measurements_hourly', 'measurements_daily']) {
        await this.prisma.$executeRawUnsafe(
          `CALL refresh_continuous_aggregate('${view}', now() - make_interval(days => ${LATE_DATA_DAYS}), NULL)`,
        );
      }
    } catch (e) {
      this.logger.error(`recalcul des agrégats impossible : ${String(e)}`);
    }
  }

  async stats(): Promise<{ tables: TableStats[]; jobs: JobStats[] }> {
    const tables: TableStats[] = [];
    const retention = await this.retentionByTable();
    for (const table of TABLES) {
      // Noms de tables fixes (liste TABLES) : pas d'entrée utilisateur dans le SQL.
      const [size] = await this.prisma.$queryRawUnsafe<
        Array<{ bytes: bigint | null; rows: bigint | null; total: bigint }>
      >(
        `SELECT hypertable_size('${table}') AS bytes,
           approximate_row_count('${table}') AS rows,
           (SELECT count(*) FROM show_chunks('${table}')) AS total`,
      );
      // Seules les hypertables de données brutes sont compressées.
      const [comp] = COMPRESSED.has(table)
        ? await this.prisma.$queryRawUnsafe<
            Array<{
              compressed: bigint;
              before: bigint | null;
              after: bigint | null;
            }>
          >(
            `SELECT count(*) FILTER (WHERE compression_status = 'Compressed') AS compressed,
               sum(before_compression_total_bytes) AS before,
               sum(after_compression_total_bytes) AS after
             FROM chunk_compression_stats('${table}')`,
          )
        : [{ compressed: 0n, before: null, after: null }];
      const row = { ...size, ...comp };
      const before = Number(row.before ?? 0);
      const after = Number(row.after ?? 0);
      tables.push({
        table,
        totalBytes: Number(row.bytes ?? 0),
        rowsEstimate: Number(row.rows ?? 0),
        chunks: {
          total: Number(row.total),
          compressed: Number(row.compressed),
        },
        compressionRatio:
          before > 0 && after > 0
            ? Math.round((before / after) * 10) / 10
            : null,
        retentionDays: retention.get(table) ?? null,
      });
    }
    const jobs = await this.prisma.$queryRaw<
      Array<{
        jobId: number;
        kind: string;
        table: string;
        lastRunStatus: string | null;
        lastSuccess: Date | null;
        nextStart: Date | null;
        totalFailures: bigint | null;
      }>
    >`
      SELECT j.job_id AS "jobId", j.proc_name AS kind, j.hypertable_name AS "table",
        s.last_run_status AS "lastRunStatus", s.last_successful_finish AS "lastSuccess",
        s.next_start AS "nextStart", s.total_failures AS "totalFailures"
      FROM timescaledb_information.jobs j
      LEFT JOIN timescaledb_information.job_stats s ON s.job_id = j.job_id
      WHERE j.hypertable_name IS NOT NULL
      ORDER BY j.job_id
    `;
    const names = await this.viewNames();
    return {
      tables,
      jobs: jobs.map((j) => ({
        ...j,
        table: names.get(j.table) ?? j.table,
        totalFailures: Number(j.totalFailures ?? 0),
      })),
    };
  }

  /** Met à jour les jauges Prometheus, au plus une fois par minute. */
  async refreshGauges() {
    if (Date.now() - this.gaugesAt < GAUGES_TTL_MS) return;
    this.gaugesAt = Date.now();
    try {
      const { tables, jobs } = await this.stats();
      for (const t of tables) {
        storageBytes.set({ table: t.table }, t.totalBytes);
        storageRows.set({ table: t.table }, t.rowsEstimate);
        storageChunks.set(
          { table: t.table, state: 'compressed' },
          t.chunks.compressed,
        );
        storageChunks.set(
          { table: t.table, state: 'uncompressed' },
          t.chunks.total - t.chunks.compressed,
        );
        if (t.compressionRatio !== null) {
          storageCompressionRatio.set({ table: t.table }, t.compressionRatio);
        }
      }
      jobLastRunFailed.reset();
      for (const j of jobs) {
        jobLastRunFailed.set(
          { job: `${j.kind}#${j.jobId}`, table: j.table },
          j.lastRunStatus === 'Failed' ? 1 : 0,
        );
      }
    } catch (e) {
      this.logger.warn(`état du stockage indisponible : ${String(e)}`);
    }
  }

  /** Durée de conservation en place, en jours, par table. */
  private async retentionByTable(): Promise<Map<string, number>> {
    const rows = await this.prisma.$queryRaw<
      Array<{ table: string; days: number }>
    >`
      SELECT hypertable_name AS "table",
        EXTRACT(EPOCH FROM (config->>'drop_after')::interval)::int / 86400 AS days
      FROM timescaledb_information.jobs
      WHERE proc_name = 'policy_retention'
    `;
    const names = await this.viewNames();
    return new Map(rows.map((r) => [names.get(r.table) ?? r.table, r.days]));
  }

  /** Nom lisible des hypertables internes des agrégats continus. */
  private async viewNames(): Promise<Map<string, string>> {
    const rows = await this.prisma.$queryRaw<
      Array<{ internal: string; view: string }>
    >`
      SELECT materialization_hypertable_name AS internal, view_name AS view
      FROM timescaledb_information.continuous_aggregates
    `;
    return new Map(rows.map((r) => [r.internal, r.view]));
  }
}
