import {
  csvLine,
  csvText,
  csvValue,
  type CsvDialect,
} from '../measurements/csv.js';
import type {
  AlertDelay,
  DeviceQuality,
  GatewayQuality,
} from './quality.service.js';

export type QualityTable = 'devices' | 'alerts' | 'gateways';

interface Report {
  devices: DeviceQuality[];
  alertDelays: AlertDelay[];
  gateways: GatewayQuality[];
}

type Cell = string | number | null;

/** Un tableau du rapport de qualité en CSV (BOM pour Excel en français). */
export function qualityCsv(
  report: Report,
  table: QualityTable,
  dialect: CsvDialect,
): string {
  const [head, rows] = tables(report)[table];
  const cell = (v: Cell) =>
    typeof v === 'string' ? csvText(v, dialect) : csvValue(v, dialect);
  return (
    (dialect === 'semicolon' ? '﻿' : '') +
    csvLine(head, dialect) +
    rows.map((r) => csvLine(r.map(cell), dialect)).join('')
  );
}

function tables(r: Report): Record<QualityTable, [string[], Cell[][]]> {
  return {
    devices: [
      [
        'device_id',
        'device_name',
        'frames',
        'received',
        'expected',
        'delivery_rate',
        'first_at',
        'last_at',
        'longest_gap_minutes',
        'continuous_days',
        'low_sf_share',
        'rssi_median',
        'snr_median',
        'battery_name',
        'battery_last',
        'battery_slope_per_day',
        'autonomy_days',
        'battery_stable',
      ],
      r.devices.map((d) => [
        d.deviceId,
        d.name,
        d.frames,
        d.received,
        d.expected,
        d.deliveryRate,
        d.firstAt,
        d.lastAt,
        d.longestGapMinutes,
        d.continuousDays,
        d.lowSfShare,
        d.rssi,
        d.snr,
        d.battery?.name ?? null,
        d.battery?.last ?? null,
        d.battery?.slopePerDay ?? null,
        d.battery?.autonomyDays == null ||
        !Number.isFinite(d.battery.autonomyDays)
          ? null
          : d.battery.autonomyDays,
        d.battery ? String(d.battery.stable) : null,
      ]),
    ],
    alerts: [
      [
        'alert_id',
        'device_id',
        'device_name',
        'rule',
        'measured_at',
        'sms_at',
        'delay_seconds',
      ],
      r.alertDelays.map((a) => [
        a.alertId,
        a.deviceId,
        a.deviceName,
        a.rule,
        a.measuredAt,
        a.smsAt,
        a.delaySeconds,
      ]),
    ],
    gateways: [
      [
        'gateway_id',
        'gateway_name',
        'state',
        'availability',
        'outages',
        'down_minutes',
      ],
      r.gateways.map((g) => [
        g.id,
        g.name,
        g.state,
        g.availability,
        g.outages,
        g.downMinutes,
      ]),
    ],
  };
}
