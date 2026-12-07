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

export type Principal = UserPrincipal | ApiKeyPrincipal;

/** Rôle effectif d'un principal sur un locataire (null = aucun accès). */
export function roleIn(
  principal: Principal,
  tenantId: string,
): TenantRole | null {
  if (principal.kind === 'apiKey')
    return principal.tenantId === tenantId ? 'VIEWER' : null;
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
