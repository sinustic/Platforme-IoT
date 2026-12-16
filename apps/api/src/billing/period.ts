/** Mois de facturation, en UTC (comme le quota SMS). */
export interface Period {
  /** `AAAA-MM` */
  key: string;
  /** Premier instant du mois. */
  start: Date;
  /** Premier instant du mois suivant. */
  end: Date;
}

const KEY = /^(\d{4})-(0[1-9]|1[0-2])$/;

export function periodOf(date: Date): Period {
  return make(date.getUTCFullYear(), date.getUTCMonth());
}

/** Lit `AAAA-MM` ; null si le format est faux. */
export function parsePeriod(key: string): Period | null {
  const m = KEY.exec(key);
  return m ? make(Number(m[1]), Number(m[2]) - 1) : null;
}

export function previousPeriod(p: Period): Period {
  return make(p.start.getUTCFullYear(), p.start.getUTCMonth() - 1);
}

/** Le mois est terminé : on peut le clôturer. */
export function isOver(p: Period, now = new Date()): boolean {
  return p.end.getTime() <= now.getTime();
}

function make(year: number, month: number): Period {
  const start = new Date(Date.UTC(year, month, 1));
  const end = new Date(Date.UTC(year, month + 1, 1));
  const key = `${start.getUTCFullYear()}-${String(start.getUTCMonth() + 1).padStart(2, '0')}`;
  return { key, start, end };
}
