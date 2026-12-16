/** 730 → « 24 mois », 365 → « 12 mois », 30 → « 30 jours ». */
export function durationLabel(days: number): string {
  if (days >= 60 && days % 365 === 0) return `${(days / 365) * 12} mois`
  if (days >= 60 && days % 30 === 0) return `${days / 30} mois`
  return `${days} jours`
}
