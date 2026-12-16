/** Grille d'une offre (montants entiers en FCFA). */
export interface Pricing {
  pricePerDevice: number;
  monthlyFee: number;
  smsIncluded: number;
  smsPrice: number;
}

export interface UsageCounts {
  /** Objets facturés selon le mode de comptage. */
  billedDevices: number;
  smsPlatform: number;
}

export interface Charges {
  devices: number;
  sms: number;
  /** SMS de la plateforme au-delà de ceux inclus. */
  smsBilled: number;
  fee: number;
  total: number;
}

export const NO_PRICING: Pricing = {
  pricePerDevice: 0,
  monthlyFee: 0,
  smsIncluded: 0,
  smsPrice: 0,
};

/**
 * Montant du mois : forfait + objets facturés × prix par objet + SMS de la
 * plateforme au-delà de ceux inclus × prix du SMS.
 */
export function charges(pricing: Pricing, usage: UsageCounts): Charges {
  const smsBilled = Math.max(0, usage.smsPlatform - pricing.smsIncluded);
  const devices = usage.billedDevices * pricing.pricePerDevice;
  const sms = smsBilled * pricing.smsPrice;
  const fee = pricing.monthlyFee;
  return { devices, sms, smsBilled, fee, total: fee + devices + sms };
}
