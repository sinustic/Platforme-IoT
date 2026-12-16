import {
  createParamDecorator,
  type ExecutionContext,
  SetMetadata,
} from '@nestjs/common';
import type { Principal } from './principal.js';

export const IS_PUBLIC = 'isPublic';

/** Route accessible sans authentification. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** Principal authentifié de la requête (utilisateur ou clé API). */
export const CurrentPrincipal = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): Principal =>
    ctx.switchToHttp().getRequest<{ principal: Principal }>().principal,
);

export const ALLOW_WITHOUT_MFA = 'allowWithoutMfa';

/**
 * Route accessible à un administrateur qui n'a pas encore activé la double
 * authentification exigée (consultation du compte et activation).
 */
export const AllowWithoutMfa = () => SetMetadata(ALLOW_WITHOUT_MFA, true);
