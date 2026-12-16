/**
 * Plafond de conservation pour toute la plateforme, appliqué par TimescaleDB
 * en supprimant des morceaux entiers (instantané, sans coût de suppression).
 * La conservation par espace (lot 11c, RETENTION_*_DAYS) reste la règle
 * métier ; ce plafond est désactivé par défaut et doit rester supérieur ou
 * égal à la plus longue conservation accordée à un espace.
 */
export const RETENTION_TABLES = {
  uplinks: {
    env: 'STORAGE_RETENTION_UPLINKS_DAYS',
    defaultDays: 0,
    minDays: 30,
    label: 'trames brutes (métadonnées radio et charge utile)',
  },
  measurements: {
    env: 'STORAGE_RETENTION_MEASUREMENTS_DAYS',
    defaultDays: 0,
    minDays: 60,
    label: 'mesures brutes',
  },
  measurements_hourly: {
    env: 'STORAGE_RETENTION_HOURLY_DAYS',
    defaultDays: 0,
    minDays: 60,
    label: 'agrégats horaires',
  },
} as const;

export type RetentionTable = keyof typeof RETENTION_TABLES;

/**
 * Fenêtre (jours) que le recalcul nocturne des agrégats reprend pour intégrer
 * les mesures arrivées en retard. Les mesures brutes et les agrégats horaires
 * doivent être conservés plus longtemps (minDays), sinon le recalcul
 * effacerait des agrégats dont les données sources ont disparu.
 */
export const LATE_DATA_DAYS = 30;

/**
 * Lit la durée de conservation (en jours) d'une table. 0 ou vide : garder
 * indéfiniment. Une valeur invalide ou trop courte lève une erreur au démarrage
 * plutôt que d'effacer des données par surprise.
 */
export function retentionDays(
  table: RetentionTable,
  env: NodeJS.ProcessEnv = process.env,
): number {
  const spec = RETENTION_TABLES[table];
  const raw = env[spec.env]?.trim();
  if (raw === undefined || raw === '') return spec.defaultDays;
  const days = Number(raw);
  if (!Number.isInteger(days) || days < 0) {
    throw new Error(
      `${spec.env} doit être un nombre entier de jours (0 = sans limite)`,
    );
  }
  if (days > 0 && days < spec.minDays) {
    throw new Error(
      `${spec.env} : ${spec.minDays} jours minimum (ou 0 pour tout garder)`,
    );
  }
  return days;
}
