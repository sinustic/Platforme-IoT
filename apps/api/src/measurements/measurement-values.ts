import type { Measurement, MeasurementValue } from '@sinusiot/message-model';

/** Colonnes de stockage d'une valeur : une seule est renseignée selon le type. */
export interface StoredValue {
  valueNum: number | null;
  valueText: string | null;
  valueBool: boolean | null;
}

export function toStoredValue(value: MeasurementValue): StoredValue {
  return {
    valueNum: typeof value === 'number' ? value : null,
    valueText: typeof value === 'string' ? value : null,
    valueBool: typeof value === 'boolean' ? value : null,
  };
}

export function fromStoredValue(row: StoredValue): MeasurementValue | null {
  return row.valueNum ?? row.valueText ?? row.valueBool ?? null;
}

/** Garde la dernière valeur quand un message répète une grandeur. */
export function uniqueByName(measurements: Measurement[]): Measurement[] {
  return [...new Map(measurements.map((m) => [m.name, m])).values()];
}
