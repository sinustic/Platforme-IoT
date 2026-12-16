import type { UserPrincipal } from './principal.js';

/**
 * Double authentification des administrateurs : `required` (défaut en
 * production) ou `optional` (défaut ailleurs), réglée par AUTH_ADMIN_2FA.
 */
export function adminMfaRequired(): boolean {
  const v = process.env.AUTH_ADMIN_2FA;
  if (v === 'required') return true;
  if (v === 'optional') return false;
  return process.env.NODE_ENV === 'production';
}

/** Super-admin, ou administrateur d'au moins un espace (rôles directs). */
export function isAdminAccount(
  p: Pick<UserPrincipal, 'isSuperAdmin' | 'roles'>,
) {
  return p.isSuperAdmin || [...p.roles.values()].includes('ADMIN');
}
