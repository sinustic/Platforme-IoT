import { describe, expect, it } from 'vitest'
import { actorKind, auditLabel, outcome } from './audit'
import { durationLabel } from './retention'

describe('journal d’audit', () => {
  it('traduit les actions connues et garde les autres telles quelles', () => {
    expect(auditLabel('POST /tenants/:id/api-keys')).toBe('Clé API créée')
    expect(auditLabel('auth.login')).toBe('Connexion')
    expect(auditLabel('DELETE /devices/:id')).toBe('Objet supprimé')
    expect(auditLabel('POST /quelque-chose')).toBe('POST /quelque-chose')
  })

  it('classe le résultat et l’auteur', () => {
    expect(outcome(201)).toEqual({ label: 'réussi', tone: 'ok' })
    expect(outcome(403).tone).toBe('denied')
    expect(outcome(500).label).toBe('erreur 500')
    expect(actorKind('client')).toBe('application')
  })
})

describe('durées de conservation', () => {
  it('affiche les durées en mois quand elles tombent juste', () => {
    expect(durationLabel(730)).toBe('24 mois')
    expect(durationLabel(365)).toBe('12 mois')
    expect(durationLabel(180)).toBe('6 mois')
    expect(durationLabel(30)).toBe('30 jours')
    expect(durationLabel(45)).toBe('45 jours')
  })
})
