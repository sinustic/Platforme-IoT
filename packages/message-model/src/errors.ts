/** Erreur levée quand une donnée entrante ne peut pas être normalisée. */
export class InvalidPayloadError extends Error {
  readonly reason: string

  constructor(reason: string) {
    super(`Charge entrante invalide : ${reason}`)
    this.name = 'InvalidPayloadError'
    this.reason = reason
  }
}
