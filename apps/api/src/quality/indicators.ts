/**
 * Calculs des indicateurs de qualité de service, sans accès à la base :
 * disponibilité sur une période, percentiles, autonomie projetée et
 * comparaison aux cibles.
 */

/** Cibles par défaut d'un pilote (modifiables par variables d'environnement). */
export interface Targets {
  /** Part des trames attendues effectivement reçues (0 à 1). */
  deliveryRate: number;
  /** Délai maximal entre la mesure et l'envoi du SMS, en secondes. */
  alertDelaySeconds: number;
  /** Disponibilité minimale d'une passerelle (0 à 1). */
  gatewayAvailability: number;
  /** Part minimale des trames en SF7 à SF9 (0 à 1). */
  lowSfShare: number;
  /** Autonomie minimale projetée, en jours. */
  autonomyDays: number;
  /** Durée de fonctionnement continu visée, en jours. */
  continuousDays: number;
}

const num = (name: string, fallback: number) => {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? v : fallback;
};

export function targetsFromEnv(): Targets {
  return {
    deliveryRate: num('QUALITY_TARGET_DELIVERY', 0.95),
    alertDelaySeconds: num('QUALITY_TARGET_ALERT_SECONDS', 120),
    gatewayAvailability: num('QUALITY_TARGET_AVAILABILITY', 0.99),
    lowSfShare: num('QUALITY_TARGET_LOW_SF', 0.7),
    autonomyDays: num('QUALITY_TARGET_AUTONOMY_DAYS', 3 * 365),
    continuousDays: num('QUALITY_TARGET_CONTINUOUS_DAYS', 100),
  };
}

export type Verdict = 'ok' | 'ko' | 'na';

/** `ok` si la valeur atteint la cible, `na` si elle est inconnue. */
export function atLeast(value: number | null, target: number): Verdict {
  if (value === null || !Number.isFinite(value)) return 'na';
  return value >= target ? 'ok' : 'ko';
}

export function atMost(value: number | null, target: number): Verdict {
  if (value === null || !Number.isFinite(value)) return 'na';
  return value <= target ? 'ok' : 'ko';
}

export interface Interval {
  start: Date;
  /** null : toujours en cours. */
  end: Date | null;
}

/**
 * Part du temps sans panne sur [from, to[. Les pannes sont rognées à la
 * période et fusionnées si elles se chevauchent. null si la période est vide.
 */
export function availability(
  outages: Interval[],
  from: Date,
  to: Date,
): number | null {
  const span = to.getTime() - from.getTime();
  if (span <= 0) return null;
  const clipped = outages
    .map((o) => ({
      s: Math.max(o.start.getTime(), from.getTime()),
      e: Math.min((o.end ?? to).getTime(), to.getTime()),
    }))
    .filter((o) => o.e > o.s)
    .sort((a, b) => a.s - b.s);
  let down = 0;
  let curS = -Infinity;
  let curE = -Infinity;
  for (const o of clipped) {
    if (o.s > curE) {
      if (curE > curS) down += curE - curS;
      curS = o.s;
      curE = o.e;
    } else curE = Math.max(curE, o.e);
  }
  if (curE > curS) down += curE - curS;
  return 1 - down / span;
}

/** Percentile (0 à 100) par interpolation linéaire ; null si vide. */
export function percentile(values: number[], p: number): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const rank = (p / 100) * (s.length - 1);
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  return s[lo] + (s[hi] - s[lo]) * (rank - lo);
}

/** Grandeurs reconnues pour l'état de la batterie, par ordre de préférence. */
export const BATTERY_PERCENT = [
  'battery',
  'battery.level',
  'battery_level',
  'battery.percent',
  'battery_percent',
];
export const BATTERY_VOLTAGE = ['battery.voltage', 'battery_voltage', 'vbat'];

/** Au-delà, une baisse est jugée non significative. */
export const MAX_AUTONOMY_DAYS = 3650;

export interface BatteryTrend {
  name: string;
  unit: '%' | 'V';
  last: number;
  /** Variation par jour (négative quand la batterie se vide). */
  slopePerDay: number;
  /** Durée couverte par les mesures, en jours. */
  spanDays: number;
}

/**
 * Autonomie restante projetée, en jours, par extrapolation linéaire de la
 * tendance jusqu'au seuil de coupure. null si la tendance n'est pas
 * exploitable (moins d'un jour de mesures). Infinity si la batterie ne
 * baisse pas (alimentation solaire ou secteur).
 */
export function projectedAutonomyDays(
  t: BatteryTrend | null,
  cutoffVolts: number,
): number | null {
  if (!t || t.spanDays < 1) return null;
  const cutoff = t.unit === '%' ? 0 : cutoffVolts;
  if (t.last <= cutoff) return 0;
  if (t.slopePerDay >= 0) return Infinity;
  const days = (t.last - cutoff) / -t.slopePerDay;
  // Au-delà de dix ans, la baisse n'est pas significative : batterie stable.
  return days > MAX_AUTONOMY_DAYS ? Infinity : days;
}

/** Ratio arrondi à 4 décimales, null si le dénominateur est nul. */
export function ratio(n: number, d: number): number | null {
  return d > 0 ? Math.round((n / d) * 10_000) / 10_000 : null;
}
