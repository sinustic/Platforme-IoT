// Offres et usage mensuel : types de l'API et mise en forme.

export type PlanCode = 'EDUCATION' | 'STARTUP' | 'ENTERPRISE'

export interface Pricing {
  pricePerDevice: number
  monthlyFee: number
  smsIncluded: number
  smsPrice: number
}

export type BillingMode = 'ACTIVE' | 'REGISTERED'

export const BILLING_MODE_LABEL: Record<BillingMode, string> = {
  ACTIVE: 'Objets qui ont émis dans le mois',
  REGISTERED: 'Tous les objets non désactivés',
}

export interface Plan extends Pricing {
  code: PlanCode
  billingMode: BillingMode
  name: string
  description: string | null
}

export interface SpaceUsage {
  tenantId: string
  slug: string
  name: string
  declaredDevices: number
  enabledDevices: number
  activeDevices: number
  billedDevices: number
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
  billingMode: BillingMode
  declaredDevices: number
  enabledDevices: number
  activeDevices: number
  billedDevices: number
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
