import type { TenantRole } from '../generated/prisma/client.js';

/** Rang des rôles : un rôle donne aussi les droits des rôles plus faibles. */
export const ROLE_RANK: Record<TenantRole, number> = {
  ADMIN: 3,
  OPERATOR: 2,
  VIEWER: 1,
};

export interface UserPrincipal {
  kind: 'user';
  userId: string;
  email: string;
  isSuperAdmin: boolean;
  /** tenantId → rôle */
  roles: Map<string, TenantRole>;
}

/** Une clé API agit pour un seul locataire : lecture et envoi direct de mesures. */
export interface ApiKeyPrincipal {
  kind: 'apiKey';
  keyId: string;
  tenantId: string;
}

/** Application tierce authentifiée en OAuth 2.0 (client credentials), liée à un locataire. */
export interface ClientPrincipal {
  kind: 'client';
  /** Identifiant interne du client (table oauth_clients). */
  id: string;
  clientId: string;
  tenantId: string;
  /** read : lecture des données ; ingest : envoi direct de mesures. */
  scopes: string[];
}

export type Principal = UserPrincipal | ApiKeyPrincipal | ClientPrincipal;

/** Locataire d'une identité machine (clé API ou client OAuth2), sinon null. */
export function machineTenant(principal: Principal): string | null {
  return principal.kind === 'user' ? null : principal.tenantId;
}

/** Une identité machine peut-elle envoyer des mesures ? */
export function canIngest(
  principal: Principal,
): principal is ApiKeyPrincipal | ClientPrincipal {
  if (principal.kind === 'apiKey') return true;
  return principal.kind === 'client' && principal.scopes.includes('ingest');
}

/** Rôle effectif d'un principal sur un locataire (null = aucun accès). */
export function roleIn(
  principal: Principal,
  tenantId: string,
): TenantRole | null {
  if (principal.kind === 'apiKey')
    return principal.tenantId === tenantId ? 'VIEWER' : null;
  if (principal.kind === 'client')
    return principal.tenantId === tenantId && principal.scopes.includes('read')
      ? 'VIEWER'
      : null;
  if (principal.isSuperAdmin) return 'ADMIN';
  return principal.roles.get(tenantId) ?? null;
}

export function hasRole(
  principal: Principal,
  tenantId: string,
  min: TenantRole,
): boolean {
  const role = roleIn(principal, tenantId);
  return role !== null && ROLE_RANK[role] >= ROLE_RANK[min];
}
