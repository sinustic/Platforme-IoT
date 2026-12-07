export const OPERATORS = ['gt', 'gte', 'lt', 'lte'] as const;
export type Operator = (typeof OPERATORS)[number];

export const OPERATOR_SYMBOL: Record<Operator, string> = {
  gt: '>',
  gte: '≥',
  lt: '<',
  lte: '≤',
};

/** Vrai si la valeur franchit le seuil (condition d'alerte remplie). */
export function breaches(
  operator: Operator,
  value: number,
  threshold: number,
): boolean {
  switch (operator) {
    case 'gt':
      return value > threshold;
    case 'gte':
      return value >= threshold;
    case 'lt':
      return value < threshold;
    case 'lte':
      return value <= threshold;
  }
}

const number = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 });
export const fmt = (n: number) => number.format(n);

/** « 2 h », « 45 min », « 1 j 3 h ». */
export function formatMinutes(minutes: number): string {
  const d = Math.floor(minutes / 1440);
  const h = Math.floor((minutes % 1440) / 60);
  const m = minutes % 60;
  return (
    [d && `${d} j`, h && `${h} h`, m && `${m} min`].filter(Boolean).join(' ') ||
    '0 min'
  );
}

const SEVERITY_LABEL = {
  INFO: 'Info',
  WARNING: 'Attention',
  CRITICAL: 'Critique',
} as const;

interface RuleLike {
  name: string;
  kind: 'THRESHOLD' | 'SILENCE';
  severity: keyof typeof SEVERITY_LABEL;
  measurement: string | null;
  operator: string | null;
  threshold: number | null;
  silenceMinutes: number | null;
}

/** Texte court (SMS) d'une alerte qui s'ouvre. */
export function openedText(
  rule: RuleLike,
  deviceName: string,
  value?: number,
): string {
  const head = `[SinusIoT] ${SEVERITY_LABEL[rule.severity]} : ${deviceName}`;
  if (rule.kind === 'SILENCE') {
    return `${head} n'a rien envoyé depuis ${formatMinutes(rule.silenceMinutes ?? 0)} (${rule.name}).`;
  }
  const symbol = OPERATOR_SYMBOL[rule.operator as Operator] ?? rule.operator;
  return `${head}, ${rule.measurement} = ${fmt(value ?? NaN)} (seuil ${symbol} ${fmt(rule.threshold ?? NaN)}, ${rule.name}).`;
}

/** Texte court (SMS) d'un retour à la normale. */
export function resolvedText(
  rule: RuleLike,
  deviceName: string,
  value?: number,
): string {
  if (rule.kind === 'SILENCE') {
    return `[SinusIoT] Fin d'alerte : ${deviceName} émet de nouveau (${rule.name}).`;
  }
  return `[SinusIoT] Fin d'alerte : ${deviceName}, ${rule.measurement} revenu à ${fmt(value ?? NaN)} (${rule.name}).`;
}
