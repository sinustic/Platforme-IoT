import type { MeasurementValue } from '@sinusiot/message-model';

/**
 * `comma` : CSV standard (séparateur virgule, point décimal).
 * `semicolon` : pour Excel en français (point-virgule, virgule décimale).
 */
export type CsvDialect = 'comma' | 'semicolon';

const FORMULA = /^[=+\-@\t\r]/;

/** Échappe un champ texte ; neutralise les formules (injection dans un tableur). */
export function csvText(value: string, dialect: CsvDialect): string {
  const sep = dialect === 'comma' ? ',' : ';';
  const safe = FORMULA.test(value) ? `'${value}` : value;
  return /["\n\r]/.test(safe) || safe.includes(sep)
    ? `"${safe.replace(/"/g, '""')}"`
    : safe;
}

export function csvValue(
  value: MeasurementValue | null,
  dialect: CsvDialect,
): string {
  if (value === null) return '';
  if (typeof value === 'number') {
    const s = String(value);
    return dialect === 'semicolon' ? s.replace('.', ',') : s;
  }
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  return csvText(value, dialect);
}

export function csvLine(fields: string[], dialect: CsvDialect): string {
  return fields.join(dialect === 'comma' ? ',' : ';') + '\r\n';
}
