// Offres et usage mensuel : types de l'API et mise en forme.

export type PlanCode = 'EDUCATION' | 'STARTUP' | 'ENTERPRISE'

export interface Pricing {
  pricePerDevice: number
  monthlyFee: number
  smsIncluded: number
  smsPrice: number
}

export interface Plan extends Pricing {
  code: PlanCode
  name: string
  description: string | null
}

export interface SpaceUsage {
  tenantId: string
  slug: string
  name: string
  declaredDevices: number
  activeDevices: number
  messages: number
}

export interface UsageReport {
  tenantId: string | null
  slug: string
  name: string
  month: string
  provisional: boolean
  closedAt: string | null
  plan: ({ code: PlanCode; name: string } & Pricing) | null
  declaredDevices: number
  activeDevices: number
  messages: number
  smsPlatform: number
  charges: { fee: number; devices: number; sms: number; smsBilled: number; total: number }
  currency: 'XOF'
  spaces: SpaceUsage[]
}

const integer = new Intl.NumberFormat('fr-FR')

/** 12 600 FCFA */
export function formatFcfa(amount: number): string {
  return `${integer.format(amount)} FCFA`
}

export function formatCount(n: number): string {
  return integer.format(n)
}

/** `AAAA-MM` du mois en cours (UTC, comme l'API). */
export function currentMonth(now = new Date()): string {
  return now.toISOString().slice(0, 7)
}

/** « décembre 2026 » */
export function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number)
  return new Intl.DateTimeFormat('fr-FR', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, 1)))
}

/** Le mois est terminé : il peut être clôturé. */
export function isMonthOver(month: string, now = new Date()): boolean {
  return month < currentMonth(now)
}
