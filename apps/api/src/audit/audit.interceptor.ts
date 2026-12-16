import {
  CallHandler,
  ExecutionContext,
  HttpException,
  Injectable,
  NestInterceptor,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import { from, Observable, switchMap, tap } from 'rxjs';
import type { Prisma } from '../generated/prisma/client.js';
import type { Principal } from '../auth/principal.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { actorOf, AuditService } from './audit.service.js';

export const NO_AUDIT = 'noAudit';
/** Route non tracée automatiquement (volume d'ingestion, ou trace écrite à la main). */
export const NoAudit = () => SetMetadata(NO_AUDIT, true);

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const SENSITIVE = /pass|secret|key|token|code|config|credential/i;

type Req = Request & { principal?: Principal };

/**
 * Trace chaque requête qui modifie des données (POST, PUT, PATCH, DELETE),
 * réussie ou refusée : auteur, espace concerné, route, cible, code de réponse,
 * adresse IP et champs envoyés (sans mots de passe, secrets ni clés).
 */
@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(
    private readonly audit: AuditService,
    private readonly prisma: PrismaService,
    private readonly reflector: Reflector,
  ) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (ctx.getType() !== 'http') return next.handle();
    const req = ctx.switchToHttp().getRequest<Req>();
    const skip = this.reflector.getAllAndOverride<boolean>(NO_AUDIT, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (skip || !MUTATING.has(req.method)) return next.handle();

    const route = routeOf(req);
    const params = (req.params ?? {}) as Record<string, string>;
    // Résolu avant l'action : après une suppression, la cible n'existe plus.
    const tenant = this.resolveTenant(route, params);
    const write = (status: number) =>
      void tenant.then(async (tenantId) =>
        this.audit.record({
          actor: await this.audit.withActorLabel(actorOf(req.principal)),
          action: `${req.method} ${route}`,
          tenantId,
          targetId: targetOf(params),
          status,
          ip: req.ip ?? null,
          details: details(req),
        }),
      );

    return from(tenant).pipe(
      switchMap(() => next.handle()),
      tap({
        next: () =>
          write(ctx.switchToHttp().getResponse<Response>().statusCode),
        error: (e: unknown) =>
          write(e instanceof HttpException ? e.getStatus() : 500),
      }),
    );
  }

  private async resolveTenant(
    route: string,
    params: Record<string, string>,
  ): Promise<string | null> {
    if (params.tenantId) return params.tenantId;
    const [, root] = route.split('/');
    const id = params.id ?? params.deviceId;
    if (!id) return null;
    try {
      switch (root) {
        case 'tenants':
          return params.id;
        case 'devices':
          return (
            (
              await this.prisma.device.findUnique({
                where: { id },
                select: { tenantId: true },
              })
            )?.tenantId ?? null
          );
        case 'webhooks':
          return (
            (
              await this.prisma.webhook.findUnique({
                where: { id },
                select: { tenantId: true },
              })
            )?.tenantId ?? null
          );
        case 'alert-rules':
          return (
            (
              await this.prisma.alertRule.findUnique({
                where: { id },
                select: { tenantId: true },
              })
            )?.tenantId ?? null
          );
        case 'alerts':
          return (
            (
              await this.prisma.alert.findUnique({
                where: { id },
                select: { tenantId: true },
              })
            )?.tenantId ?? null
          );
        case 'fuota':
          return (
            (
              await this.prisma.fuotaCampaign.findUnique({
                where: { id },
                select: { tenantId: true },
              })
            )?.tenantId ?? null
          );
        default:
          return null;
      }
    } catch {
      // Identifiant mal formé : la route répondra 400 ou 404.
      return null;
    }
  }
}

/** Chemin de la route sans le préfixe de l'API, ex. `/tenants/:tenantId/webhooks`. */
export function routeOf(req: Request): string {
  const path = (req.route as { path?: string } | undefined)?.path ?? req.path;
  return path.replace(/^\/api\/v1/, '') || '/';
}

function targetOf(params: Record<string, string>): string | null {
  const keys = Object.keys(params).filter((k) => k !== 'tenantId');
  // Le dernier paramètre désigne la ressource visée (ex. :keyId dans /tenants/:id/api-keys/:keyId).
  return keys.length ? params[keys[keys.length - 1]] : null;
}

/** Champs envoyés, sans secrets, tronqués : de quoi comprendre l'action. */
export function sanitize(value: unknown, depth = 0): unknown {
  if (value === null || typeof value !== 'object') {
    return typeof value === 'string' && value.length > 200
      ? `${value.slice(0, 200)}…`
      : value;
  }
  if (depth >= 2) return '…';
  if (Array.isArray(value))
    return value.slice(0, 20).map((v) => sanitize(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = SENSITIVE.test(k) ? '•••' : sanitize(v, depth + 1);
  }
  return out;
}

function details(req: Req): Prisma.InputJsonValue | undefined {
  const body: unknown = req.body;
  if (!body || typeof body !== 'object' || !Object.keys(body).length)
    return undefined;
  return { body: sanitize(body) } as Prisma.InputJsonValue;
}
