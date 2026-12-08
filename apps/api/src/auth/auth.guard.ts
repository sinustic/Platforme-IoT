import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import { PrismaService } from '../prisma/prisma.service.js';
import { hashApiKey } from './api-key.util.js';
import { IS_PUBLIC } from './decorators.js';
import { ROLE_RANK, type Principal } from './principal.js';

export interface JwtPayload {
  sub: string;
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
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (isPublic) return true;

    const req = ctx
      .switchToHttp()
      .getRequest<Request & { principal?: Principal }>();
    req.principal = await this.authenticate(req);
    return true;
  }

  private async authenticate(req: Request): Promise<Principal> {
    const apiKey = req.header('x-api-key');
    if (apiKey) return this.fromApiKey(apiKey);

    const [scheme, token] = (req.header('authorization') ?? '').split(' ');
    if (scheme === 'Bearer' && token) return this.fromJwt(token);

    throw new UnauthorizedException('authentification requise');
  }

  private async fromJwt(token: string): Promise<Principal> {
    let payload: JwtPayload;
    try {
      payload = await this.jwt.verifyAsync<JwtPayload>(token);
    } catch {
      throw new UnauthorizedException('jeton invalide ou expiré');
    }
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      include: { memberships: true },
    });
    if (!user) throw new UnauthorizedException('compte introuvable');
    const roles = new Map(user.memberships.map((m) => [m.tenantId, m.role]));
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
    return {
      kind: 'user',
      userId: user.id,
      email: user.email,
      isSuperAdmin: user.isSuperAdmin,
      roles,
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
