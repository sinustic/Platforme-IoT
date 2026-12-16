// Libellés lisibles des actions du journal d'audit.

const LABELS: [RegExp, string][] = [
  [/^auth\.login$/, 'Connexion'],
  [/^auth\.login\.2fa$/, 'Code de double authentification'],
  [/^auth\.2fa\.enable$/, 'Double authentification activée'],
  [/^auth\.2fa\.disable$/, 'Double authentification désactivée'],
  [/^auth\.2fa\.reset$/, 'Double authentification remise à zéro'],
  [/^auth\.2fa\.recovery-codes$/, 'Nouveaux codes de secours'],
  [/^oauth\.token$/, 'Jeton OAuth2 demandé'],
  [/^tenant\.export$/, 'Export JSON de l’espace'],
  [/^POST \/tenants$/, 'Espace créé'],
  [/^PATCH \/tenants\/:id$/, 'Espace modifié'],
  [/^POST \/tenants\/:id\/subtenants$/, 'Sous-espace créé'],
  [/^POST \/tenants\/:id\/members$/, 'Membre ajouté'],
  [/^DELETE \/tenants\/:id\/members\/:userId$/, 'Membre retiré'],
  [/^POST \/tenants\/:id\/api-keys$/, 'Clé API créée'],
  [/^DELETE \/tenants\/:id\/api-keys\/:keyId$/, 'Clé API révoquée'],
  [/^POST \/tenants\/:id\/mqtt-credentials$/, 'Compte MQTT créé'],
  [/^DELETE \/mqtt-credentials|mqtt-credentials\/:credentialId$/, 'Compte MQTT révoqué'],
  [/^POST \/tenants\/:tenantId\/oauth-clients$/, 'Application OAuth2 créée'],
  [/^DELETE \/tenants\/:tenantId\/oauth-clients\/:clientId$/, 'Application OAuth2 révoquée'],
  [/^PUT \/tenants\/:tenantId\/retention$/, 'Durées de conservation modifiées'],
  [/^POST \/tenants\/:tenantId\/devices$/, 'Objet ajouté'],
  [/^PATCH \/devices\/:id$/, 'Objet modifié'],
  [/^DELETE \/devices\/:id$/, 'Objet supprimé'],
  [/^PUT \/devices\/:id\/lorawan\/key$/, 'Clé LoRaWAN modifiée'],
  [/^POST \/tenants\/:tenantId\/lorawan\/import$/, 'Objets LoRaWAN importés'],
  [/^POST \/tenants\/:tenantId\/alert-rules$/, 'Règle d’alerte créée'],
  [/^PATCH \/alert-rules\/:id$/, 'Règle d’alerte modifiée'],
  [/^DELETE \/alert-rules\/:id$/, 'Règle d’alerte supprimée'],
  [/^POST \/alerts\/:id\/acknowledge$/, 'Alerte acquittée'],
  [/^POST \/tenants\/:tenantId\/webhooks$/, 'Webhook créé'],
  [/^PATCH \/webhooks\/:id$/, 'Webhook modifié'],
  [/^DELETE \/webhooks\/:id$/, 'Webhook supprimé'],
  [/^POST \/webhooks\/:id\/rotate-secret$/, 'Secret de webhook renouvelé'],
  [/^POST \/tenants\/:tenantId\/fuota$/, 'Campagne de mise à jour créée'],
  [/^POST \/fuota\/:id\/start$/, 'Mise à jour lancée'],
  [/sms/, 'Réglages SMS modifiés'],
]

export function auditLabel(action: string): string {
  return LABELS.find(([re]) => re.test(action))?.[1] ?? action
}

export function actorKind(type: string): string {
  switch (type) {
    case 'apiKey':
      return 'clé API'
    case 'client':
      return 'application'
    case 'system':
      return 'système'
    case 'anonymous':
      return 'inconnu'
    default:
      return 'compte'
  }
}

/** Réussi (2xx), refusé (401/403/404) ou en erreur. */
export function outcome(status: number): { label: string; tone: 'ok' | 'denied' | 'error' } {
  if (status === 0 || (status >= 200 && status < 300)) return { label: 'réussi', tone: 'ok' }
  if (status === 401 || status === 403 || status === 404) return { label: 'refusé', tone: 'denied' }
  return { label: `erreur ${status}`, tone: 'error' }
}
