export const OPERATORS = [
  'gt',
  'gte',
  'lt',
  'lte',
  'between',
  'outside',
] as const;
export type Operator = (typeof OPERATORS)[number];
/** Comparaisons à deux bornes : `threshold` (basse) et `thresholdHigh` (haute). */
export const RANGE_OPERATORS: readonly Operator[] = ['between', 'outside'];

export const OPERATOR_SYMBOL: Record<Operator, string> = {
  gt: '>',
  gte: '≥',
  lt: '<',
  lte: '≤',
  between: 'entre',
  outside: 'hors de',
};

/** Vrai si la valeur franchit le seuil (condition d'alerte remplie). */
export function breaches(
  operator: Operator,
  value: number,
  threshold: number,
  high = threshold,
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
    case 'between':
      return value >= threshold && value <= high;
    case 'outside':
      return value < threshold || value > high;
  }
}

/**
 * breach : la condition est remplie ; clear : retour franc à la normale ;
 * hold : entre les deux (dans la marge d'hystérésis), rien ne change.
 */
export type Verdict = 'breach' | 'clear' | 'hold';

/**
 * Juge une valeur numérique avec une marge de retour à la normale.
 * Ex. niveau > 5 m avec hystérésis 0,2 : alerte au-dessus de 5, fin d'alerte
 * seulement sous 4,8, pour ne pas envoyer dix SMS quand le niveau oscille.
 */
export function judgeNumber(
  operator: Operator,
  value: number,
  threshold: number,
  high = threshold,
  hysteresis = 0,
): Verdict {
  if (breaches(operator, value, threshold, high)) return 'breach';
  const h = Math.max(0, hysteresis);
  if (!h) return 'clear';
  switch (operator) {
    case 'gt':
    case 'gte':
      return value < threshold - h ? 'clear' : 'hold';
    case 'lt':
    case 'lte':
      return value > threshold + h ? 'clear' : 'hold';
    case 'between':
      return value < threshold - h || value > high + h ? 'clear' : 'hold';
    case 'outside':
      return value >= threshold + h && value <= high - h ? 'clear' : 'hold';
  }
}

const TRUE_WORDS = new Set([
  'true',
  '1',
  'on',
  'oui',
  'yes',
  'allumé',
  'allume',
  'actif',
  'active',
]);
const FALSE_WORDS = new Set([
  'false',
  '0',
  'off',
  'non',
  'no',
  'éteint',
  'eteint',
  'inactif',
  'inactive',
]);

/**
 * Forme comparable d'un état : « true »/« false » pour un booléen (ou on/off,
 * allumé/éteint, 1/0), sinon le texte en minuscules sans espaces autour.
 */
export function normalizeState(value: unknown): string | null {
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') {
    if (value === 1) return 'true';
    if (value === 0) return 'false';
    return Number.isFinite(value) ? String(value) : null;
  }
  if (typeof value !== 'string') return null;
  const s = value.trim().toLowerCase();
  if (!s) return null;
  if (TRUE_WORDS.has(s)) return 'true';
  if (FALSE_WORDS.has(s)) return 'false';
  return s;
}

/** Libellé lisible d'un état normalisé. */
export function stateLabel(state: string): string {
  return state === 'true' ? 'allumé' : state === 'false' ? 'éteint' : state;
}

export function judgeState(expected: string, value: unknown): Verdict | null {
  const state = normalizeState(value);
  if (state === null) return null;
  return state === normalizeState(expected) ? 'breach' : 'clear';
}

/** Variation par heure entre deux points ; nulle si l'écart est trop court. */
export function ratePerHour(
  from: { time: Date; value: number },
  to: { time: Date; value: number },
  minSpanMs: number,
): number | null {
  const span = to.time.getTime() - from.time.getTime();
  if (span < Math.max(minSpanMs, 1)) return null;
  return ((to.value - from.value) * 3_600_000) / span;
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
  kind: 'THRESHOLD' | 'SILENCE' | 'RATE' | 'STATE';
  severity: keyof typeof SEVERITY_LABEL;
  measurement: string | null;
  operator: string | null;
  threshold: number | null;
  thresholdHigh?: number | null;
  windowMinutes?: number | null;
  stateValue?: string | null;
  silenceMinutes: number | null;
}

/** Valeur vue : nombre (seuil), variation par heure (vitesse) ou état normalisé. */
export type Observed = number | string;

function condition(rule: RuleLike): string {
  const op = rule.operator as Operator;
  const t = fmt(rule.threshold ?? NaN);
  const unit = rule.kind === 'RATE' ? '/h' : '';
  if (op === 'between')
    return `entre ${t} et ${fmt(rule.thresholdHigh ?? NaN)}`;
  if (op === 'outside') return `plage ${t} à ${fmt(rule.thresholdHigh ?? NaN)}`;
  return `seuil ${OPERATOR_SYMBOL[op] ?? rule.operator} ${t}${unit}`;
}

function observed(rule: RuleLike, value: Observed | undefined): string {
  const m = rule.measurement;
  if (rule.kind === 'STATE') return `${m} = ${stateLabel(String(value))}`;
  if (rule.kind === 'RATE') {
    const v = typeof value === 'number' ? value : NaN;
    return `${m} ${v < 0 ? 'baisse' : 'monte'} de ${fmt(Math.abs(v))}/h sur ${formatMinutes(rule.windowMinutes ?? 0)}`;
  }
  return `${m} = ${fmt(typeof value === 'number' ? value : NaN)}`;
}

/** Texte court (SMS) d'une alerte qui s'ouvre. `lastedMinutes` : durée de la condition. */
export function openedText(
  rule: RuleLike,
  deviceName: string,
  value?: Observed,
  lastedMinutes?: number,
): string {
  const head = `[SinusIoT] ${SEVERITY_LABEL[rule.severity]} : ${deviceName}`;
  if (rule.kind === 'SILENCE') {
    return `${head} n'a rien envoyé depuis ${formatMinutes(rule.silenceMinutes ?? 0)} (${rule.name}).`;
  }
  const lasted = lastedMinutes ? ` depuis ${formatMinutes(lastedMinutes)}` : '';
  if (rule.kind === 'STATE')
    return `${head}, ${observed(rule, value)}${lasted} (${rule.name}).`;
  return `${head}, ${observed(rule, value)}${lasted} (${condition(rule)}, ${rule.name}).`;
}

/** Texte court (SMS) d'un retour à la normale. */
export function resolvedText(
  rule: RuleLike,
  deviceName: string,
  value?: Observed,
): string {
  const head = `[SinusIoT] Fin d'alerte : ${deviceName}`;
  if (rule.kind === 'SILENCE') return `${head} émet de nouveau (${rule.name}).`;
  if (rule.kind === 'RATE') {
    const v = typeof value === 'number' ? value : NaN;
    return `${head}, ${rule.measurement} varie de ${fmt(v)}/h (${rule.name}).`;
  }
  const shown =
    rule.kind === 'STATE'
      ? stateLabel(String(value))
      : fmt(typeof value === 'number' ? value : NaN);
  return `${head}, ${rule.measurement} revenu à ${shown} (${rule.name}).`;
}

/** Relance d'une alerte restée sans prise en charge. */
export function reminderText(
  message: string,
  n: number,
  max: number,
  openedAt: Date,
  now = new Date(),
): string {
  const body = message.replace(/^\[SinusIoT\] /, '');
  const minutes = Math.max(
    1,
    Math.round((now.getTime() - openedAt.getTime()) / 60_000),
  );
  return `[SinusIoT] Relance ${n}/${max}, non prise en charge depuis ${formatMinutes(minutes)} : ${body}`;
}

const dateTime = (d: Date) =>
  d.toLocaleString('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: process.env.DISPLAY_TIMEZONE ?? 'Africa/Porto-Novo',
  });

/** Message d'essai daté, pour vérifier que les destinataires reçoivent bien les alertes. */
export function testText(ruleName: string, at: Date): string {
  return `[SinusIoT] Essai de la règle « ${ruleName} », envoyé le ${dateTime(at).replace(' ', ' à ')}. Aucune action requise.`;
}
