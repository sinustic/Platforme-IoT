import { HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { AuditService } from '../audit/audit.service.js';
import type { JwtPayload } from '../auth/auth.guard.js';
import { PrismaService } from '../prisma/prisma.service.js';

export const OAUTH_SCOPES = ['read', 'ingest'] as const;
export type OAuthScope = (typeof OAUTH_SCOPES)[number];

/** Durée de vie d'un jeton d'accès, en secondes (OAUTH_TOKEN_TTL, 1 h par défaut). */
export function tokenTtl(): number {
  const v = Number(process.env.OAUTH_TOKEN_TTL);
  return Number.isInteger(v) && v >= 60 && v <= 86400 ? v : 3600;
}

const hash = (s: string) => createHash('sha256').update(s).digest('hex');

/** Erreur au format OAuth 2.0 (RFC 6749 §5.2). */
export class OAuthError extends HttpException {
  constructor(
    error:
      | 'invalid_request'
      | 'invalid_client'
      | 'unsupported_grant_type'
      | 'invalid_scope',
    description: string,
    status = error === 'invalid_client' ? 401 : 400,
  ) {
    super({ error, error_description: description }, status);
  }
}

export interface TokenRequest {
  grantType?: string;
  clientId?: string;
  clientSecret?: string;
  scope?: string;
  ip?: string | null;
}

@Injectable()
export class OAuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly audit: AuditService,
  ) {}

  list(tenantId: string) {
    return this.prisma.oAuthClient.findMany({
      where: { tenantId },
      select: {
        id: true,
        name: true,
        clientId: true,
        scopes: true,
        createdAt: true,
        lastUsedAt: true,
        revokedAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  /** Crée un client ; le secret n'est renvoyé qu'ici. */
  async create(tenantId: string, name: string, scopes: OAuthScope[]) {
    const clientId = `siotc_${randomBytes(12).toString('hex')}`;
    const clientSecret = `siots_${randomBytes(32).toString('base64url')}`;
    const client = await this.prisma.oAuthClient.create({
      data: {
        tenantId,
        name,
        clientId,
        secretHash: hash(clientSecret),
        scopes: [...new Set(scopes)],
      },
    });
    return {
      id: client.id,
      name: client.name,
      clientId,
      clientSecret,
      scopes: client.scopes,
      tokenUrl: '/api/v1/oauth/token',
    };
  }

  async revoke(tenantId: string, id: string) {
    const { count } = await this.prisma.oAuthClient.updateMany({
      where: { id, tenantId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (!count)
      throw new NotFoundException('client introuvable ou déjà révoqué');
  }

  /** Grant `client_credentials` : vérifie le client et émet un jeton d'accès. */
  async token(r: TokenRequest) {
    if (!r.grantType)
      throw new OAuthError('invalid_request', 'grant_type manquant');
    if (r.grantType !== 'client_credentials')
      throw new OAuthError(
        'unsupported_grant_type',
        'seul client_credentials est accepté',
      );
    if (!r.clientId || !r.clientSecret)
      throw new OAuthError(
        'invalid_client',
        'client_id et client_secret requis',
      );

    const client = await this.prisma.oAuthClient.findUnique({
      where: { clientId: r.clientId },
    });
    const ok =
      !!client &&
      !client.revokedAt &&
      timingSafeEqual(
        Buffer.from(hash(r.clientSecret)),
        Buffer.from(client.secretHash),
      );
    if (!client || !ok) {
      await this.audit.record({
        actor: {
          type: 'client',
          id: client?.id,
          label: r.clientId.slice(0, 64),
        },
        tenantId: client?.tenantId,
        action: 'oauth.token',
        status: 401,
        ip: r.ip,
      });
      throw new OAuthError(
        'invalid_client',
        'identifiants du client invalides',
      );
    }

    const asked = (r.scope ?? '').split(' ').filter(Boolean);
    const unknown = asked.filter((s) => !client.scopes.includes(s));
    if (unknown.length)
      throw new OAuthError(
        'invalid_scope',
        `droits non accordés : ${unknown.join(', ')}`,
      );
    const scope = (asked.length ? asked : client.scopes).join(' ');
    const ttl = tokenTtl();
    const accessToken = await this.jwt.signAsync(
      { sub: client.id, typ: 'client', scope } satisfies JwtPayload,
      { expiresIn: ttl },
    );
    await this.prisma.oAuthClient.update({
      where: { id: client.id },
      data: { lastUsedAt: new Date() },
    });
    await this.audit.record({
      actor: { type: 'client', id: client.id, label: client.clientId },
      tenantId: client.tenantId,
      action: 'oauth.token',
      status: 200,
      ip: r.ip,
      details: { scope },
    });
    return {
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: ttl,
      scope,
    };
  }
}
