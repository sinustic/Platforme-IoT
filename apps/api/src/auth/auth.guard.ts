import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import { PrismaService } from '../prisma/prisma.service.js';
import { hashApiKey } from './api-key.util.js';
import { ALLOW_WITHOUT_MFA, IS_PUBLIC } from './decorators.js';
import { adminMfaRequired, isAdminAccount } from './mfa-policy.js';
import { ROLE_RANK, type Principal } from './principal.js';

/**
 * Contenu des jetons signés par l'API :
 * - compte utilisateur : `{ sub }` ;
 * - étape intermédiaire de connexion (code de double authentification attendu) :
 *   `{ sub, typ: 'mfa' }`, refusé partout sauf sur `POST /auth/login/2fa` ;
 * - client OAuth2 : `{ sub: <id du client>, typ: 'client', scope }`.
 */
export interface JwtPayload {
  sub: string;
  typ?: 'mfa' | 'client';
  scope?: string;
  jti?: string;
}

/**
 * Garde globale : chaque route exige un jeton (`Authorization: Bearer <JWT>`)
 * ou une clé API (`X-API-Key`), sauf celles marquées @Public().
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    const isPublic = this.reflector.getAllAndOverride<boolean>(
      IS_PUBLIC,
      targets,
    );
    if (isPublic) return true;

    const req = ctx
      .switchToHttp()
      .getRequest<Request & { principal?: Principal }>();
    const { principal, mfaMissing } = await this.authenticate(req);
    req.principal = principal;
    if (
      mfaMissing &&
      !this.reflector.getAllAndOverride<boolean>(ALLOW_WITHOUT_MFA, targets)
    ) {
      throw new ForbiddenException({
        statusCode: 403,
        code: 'MFA_SETUP_REQUIRED',
        message:
          'activez la double authentification sur votre compte pour administrer la plateforme',
      });
    }
    return true;
  }

  private async authenticate(
    req: Request,
  ): Promise<{ principal: Principal; mfaMissing?: boolean }> {
    const apiKey = req.header('x-api-key');
    if (apiKey) return { principal: await this.fromApiKey(apiKey) };

    const [scheme, token] = (req.header('authorization') ?? '').split(' ');
    if (scheme === 'Bearer' && token) return this.fromJwt(token);

    throw new UnauthorizedException('authentification requise');
  }

  private async fromJwt(
    token: string,
  ): Promise<{ principal: Principal; mfaMissing?: boolean }> {
    let payload: JwtPayload;
    try {
      payload = await this.jwt.verifyAsync<JwtPayload>(token);
    } catch {
      throw new UnauthorizedException('jeton invalide ou expiré');
    }
    if (payload.typ === 'mfa')
      throw new UnauthorizedException(
        'code de double authentification attendu',
      );
    if (payload.typ === 'client')
      return { principal: await this.fromClient(payload) };

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      include: { memberships: true },
    });
    if (!user) throw new UnauthorizedException('compte introuvable');
    const direct = new Map(user.memberships.map((m) => [m.tenantId, m.role]));
    const roles = new Map(direct);
    // Un membre d'un espace a le même rôle dans ses sous-espaces (jamais l'inverse).
    if (roles.size && !user.isSuperAdmin) {
      const children = await this.prisma.tenant.findMany({
        where: { parentId: { in: [...roles.keys()] } },
        select: { id: true, parentId: true },
      });
      for (const c of children) {
        const inherited = roles.get(c.parentId!)!;
        const own = roles.get(c.id);
        if (!own || ROLE_RANK[inherited] > ROLE_RANK[own])
          roles.set(c.id, inherited);
      }
    }
    const mfaMissing =
      !user.totpEnabledAt &&
      adminMfaRequired() &&
      isAdminAccount({ isSuperAdmin: user.isSuperAdmin, roles: direct });
    return {
      principal: {
        kind: 'user',
        userId: user.id,
        email: user.email,
        isSuperAdmin: user.isSuperAdmin,
        roles,
      },
      mfaMissing,
    };
  }

  private async fromClient(payload: JwtPayload): Promise<Principal> {
    const client = await this.prisma.oAuthClient.findUnique({
      where: { id: payload.sub },
    });
    if (!client || client.revokedAt)
      throw new UnauthorizedException('client OAuth2 révoqué ou inconnu');
    const granted = (payload.scope ?? '').split(' ').filter(Boolean);
    return {
      kind: 'client',
      id: client.id,
      clientId: client.clientId,
      tenantId: client.tenantId,
      // Un retrait de droit sur le client s'applique aux jetons déjà émis.
      scopes: granted.filter((s) => client.scopes.includes(s)),
    };
  }

  private async fromApiKey(key: string): Promise<Principal> {
    const record = await this.prisma.apiKey.findUnique({
      where: { keyHash: hashApiKey(key) },
    });
    if (!record || record.revokedAt)
      throw new UnauthorizedException('clé API invalide');
    void this.prisma.apiKey
      .update({ where: { id: record.id }, data: { lastUsedAt: new Date() } })
      .catch(() => undefined);
    return { kind: 'apiKey', keyId: record.id, tenantId: record.tenantId };
  }
}
