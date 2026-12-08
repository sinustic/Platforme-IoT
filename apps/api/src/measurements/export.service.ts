import { once } from 'node:events';
import { BadRequestException, Injectable } from '@nestjs/common';
import type { Response } from 'express';
import { PrismaService } from '../prisma/prisma.service.js';
import { csvLine, csvText, csvValue, type CsvDialect } from './csv.js';
import type { ExportQuery } from './export.query.js';
import { fromStoredValue } from './measurement-values.js';

const BATCH = 5000;
const MAX_DAYS = 366;

interface Row {
  time: Date;
  deviceId: string;
  name: string;
  valueNum: number | null;
  valueText: string | null;
  valueBool: boolean | null;
  deviceName: string;
  externalId: string;
}

export interface ExportScope {
  tenantId?: string;
  deviceId?: string;
  /** Données ouvertes : seulement les objets publics. */
  publicOnly?: boolean;
}

/** Période de l'export, bornée à un an. */
export function exportRange(q: ExportQuery, now = new Date()) {
  const to = q.to ? new Date(q.to) : now;
  const from = q.from
    ? new Date(q.from)
    : new Date(to.getTime() - 30 * 86400_000);
  if (from >= to) throw new BadRequestException('from doit précéder to');
  if (to.getTime() - from.getTime() > MAX_DAYS * 86400_000)
    throw new BadRequestException(`période limitée à ${MAX_DAYS} jours`);
  return { from, to };
}

/**
 * Export CSV des mesures, envoyé au fil de l'eau par lots de 5 000 lignes :
 * la mémoire reste constante quelle que soit la période.
 */
@Injectable()
export class ExportService {
  constructor(private readonly prisma: PrismaService) {}

  async streamCsv(
    res: Response,
    scope: ExportScope,
    q: ExportQuery,
    filename: string,
  ): Promise<void> {
    const { from, to } = exportRange(q);
    const dialect: CsvDialect = q.sep ?? 'comma';
    const day = (d: Date) => d.toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${filename}_${day(from)}_${day(to)}.csv"`,
    );
    const write = async (chunk: string) => {
      if (!res.write(chunk)) await once(res, 'drain');
    };
    // BOM : Excel reconnaît l'UTF-8 (accents).
    await write(
      (dialect === 'semicolon' ? '﻿' : '') +
        csvLine(
          ['time', 'device_id', 'device_name', 'external_id', 'name', 'value'],
          dialect,
        ),
    );

    let after: Pick<Row, 'time' | 'deviceId' | 'name'> | null = null;
    for (;;) {
      if (res.destroyed) return;
      const rows: Row[] = await this.prisma.$queryRaw<Row[]>`
        SELECT m.time, m.device_id AS "deviceId", m.name,
          m.value_num AS "valueNum", m.value_text AS "valueText", m.value_bool AS "valueBool",
          d.name AS "deviceName", d.external_id AS "externalId"
        FROM measurements m
        JOIN devices d ON d.id = m.device_id
        WHERE m.time >= ${from} AND m.time < ${to}
          AND (${scope.tenantId ?? null}::uuid IS NULL OR d.tenant_id = ${scope.tenantId ?? null}::uuid)
          AND (${scope.deviceId ?? null}::uuid IS NULL OR d.id = ${scope.deviceId ?? null}::uuid)
          AND (${scope.publicOnly ?? false} = false OR d.is_public)
          AND (${q.name ?? null}::text IS NULL OR m.name = ${q.name ?? null}::text)
          AND (${after === null}
            OR (m.time, m.device_id, m.name) > (${after?.time ?? from}, ${after?.deviceId ?? '00000000-0000-0000-0000-000000000000'}::uuid, ${after?.name ?? ''}))
        ORDER BY m.time, m.device_id, m.name
        LIMIT ${BATCH}
      `;
      if (rows.length) {
        await write(
          rows
            .map((r) =>
              csvLine(
                [
                  r.time.toISOString(),
                  r.deviceId,
                  csvText(r.deviceName, dialect),
                  csvText(r.externalId, dialect),
                  csvText(r.name, dialect),
                  csvValue(fromStoredValue(r), dialect),
                ],
                dialect,
              ),
            )
            .join(''),
        );
      }
      if (rows.length < BATCH) break;
      const last = rows[rows.length - 1];
      after = { time: last.time, deviceId: last.deviceId, name: last.name };
    }
    res.end();
  }
}
