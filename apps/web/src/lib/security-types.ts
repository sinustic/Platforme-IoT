// Types des écrans Sécurité et données (OAuth2, audit, conservation) et Mon compte (2FA).

export type OAuthScope = 'read' | 'ingest'

export interface OAuthClient {
  id: string
  name: string
  clientId: string
  scopes: OAuthScope[]
  createdAt: string
  lastUsedAt: string | null
  revokedAt: string | null
}

export interface CreatedOAuthClient {
  id: string
  name: string
  clientId: string
  clientSecret: string
  scopes: OAuthScope[]
  tokenUrl: string
}

export interface AuditEntry {
  id: string
  at: string
  actorType: 'user' | 'apiKey' | 'client' | 'system' | 'anonymous'
  actorId: string | null
  actorLabel: string | null
  tenantId: string | null
  action: string
  targetId: string | null
  status: number
  ip: string | null
  details: { body?: Record<string, unknown>; [k: string]: unknown } | null
}

export interface AuditPage {
  retentionDays: number
  items: AuditEntry[]
  next: string | null
}

export interface RetentionCategory {
  category: string
  label: string
  description: string
  days: number
  defaultDays: number
  custom: boolean
  min: number
  max: number
  editable: boolean
}

export interface TwoFactorStatus {
  enabled: boolean
  enabledAt: string | null
  recoveryCodesLeft: number
  required: boolean
}
