// Outils partagés des scripts de test de charge.
import { parseArgs } from 'node:util';

/** Lit les options --nom valeur ; les valeurs par défaut fixent les types. */
export function options(defaults) {
  const { values } = parseArgs({
    options: Object.fromEntries(
      Object.keys(defaults).map((k) => [k, { type: 'string' }]),
    ),
  });
  return Object.fromEntries(
    Object.entries(defaults).map(([k, d]) => {
      const v = values[k];
      if (v === undefined) return [k, d];
      return [k, typeof d === 'number' ? Number(v) : v];
    }),
  );
}

export function percentile(sorted, p) {
  if (sorted.length === 0) return null;
  return sorted[
    Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))
  ];
}

export function summary(durationsMs) {
  const s = [...durationsMs].sort((a, b) => a - b);
  const r = (v) => (v === null ? null : Math.round(v * 10) / 10);
  return {
    n: s.length,
    p50: r(percentile(s, 50)),
    p95: r(percentile(s, 95)),
    p99: r(percentile(s, 99)),
    max: r(s.at(-1) ?? null),
  };
}

export const human = (bytes) => {
  const units = ['o', 'Ko', 'Mo', 'Go', 'To'];
  let v = Number(bytes);
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v < 10 ? 2 : 1)} ${units[i]}`;
};

export function requireTestDatabase(url) {
  if (!url) throw new Error('DATABASE_URL manquant');
  if (!/_(test|charge)(\?|$)/.test(url) && process.env.CHARGE_FORCE !== '1') {
    throw new Error(
      'DATABASE_URL doit viser une base *_test ou *_charge (CHARGE_FORCE=1 pour passer outre)',
    );
  }
}
