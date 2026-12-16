import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import type { Prisma } from '../generated/prisma/client.js';
import type { Principal } from '../auth/principal.js';
import { PrismaService } from '../prisma/prisma.service.js';

/** Durée de conservation du journal d'audit, fixée par la plateforme. */
export const AUDIT_RETENTION_DAYS = 365;

export interface AuditActor {
  type: 'user' | 'apiKey' | 'client' | 'system' | 'anonymous';
  id?: string | null;
  label?: string | null;
}

export interface AuditEntry {
  actor: AuditActor;
  action: string;
  tenantId?: string | null;
  targetId?: string | null;
  status?: number;
  ip?: string | null;
  details?: Prisma.InputJsonValue;
}

export interface AuditQuery {
  tenantId?: string;
  before?: Date;
  limit?: number;
  action?: string;
  actorId?: string;
}

export function actorOf(p: Principal | undefined): AuditActor {
  if (!p) return { type: 'anonymous' };
  if (p.kind === 'user') return { type: 'user', id: p.userId, label: p.email };
  if (p.kind === 'apiKey') return { type: 'apiKey', id: p.keyId };
  return { type: 'client', id: p.id, label: p.clientId };
}

/**
 * Journal d'audit : actions d'administration et événements de sécurité
 * (connexions, double authentification, jetons OAuth2). L'écriture ne doit
 * jamais faire échouer l'action tracée : une erreur est seulement journalisée.
 */
@Injectable()
export class AuditService {
  private readonly log = new Logger(AuditService.name);

  constructor(private readonly prisma: PrismaService) {}

  async record(entry: AuditEntry): Promise<void> {
    try {
      await this.prisma.auditLog.create({
        data: {
          actorType: entry.actor.type,
          actorId: entry.actor.id ?? null,
          actorLabel: entry.actor.label ?? null,
          tenantId: entry.tenantId ?? null,
          action: entry.action,
          targetId: entry.targetId ?? null,
          status: entry.status ?? 0,
          ip: entry.ip ?? null,
          details: entry.details,
        },
      });
    } catch (e) {
      this.log.error(`audit non enregistré (${entry.action}) : ${String(e)}`);
    }
  }

  /** Entrées les plus récentes d'abord ; pagination par date (`before`). */
  async list(q: AuditQuery) {
    const limit = Math.min(Math.max(q.limit ?? 50, 1), 200);
    const rows = await this.prisma.auditLog.findMany({
      where: {
        ...(q.tenantId ? { tenantId: q.tenantId } : {}),
        ...(q.before ? { at: { lt: q.before } } : {}),
        ...(q.action ? { action: { contains: q.action } } : {}),
        ...(q.actorId ? { actorId: q.actorId } : {}),
      },
      orderBy: { at: 'desc' },
      take: limit + 1,
    });
    const items = rows.slice(0, limit);
    return {
      items,
      next: rows.length > limit ? items[items.length - 1].at : null,
    };
  }

  /** Les libellés des clés API ne sont pas dans le jeton : on les complète ici. */
  async withActorLabel(actor: AuditActor): Promise<AuditActor> {
    if (actor.type !== 'apiKey' || !actor.id || actor.label) return actor;
    const key = await this.prisma.apiKey
      .findUnique({
        where: { id: actor.id },
        select: { name: true, prefix: true },
      })
      .catch(() => null);
    return key ? { ...actor, label: `${key.name} (${key.prefix}…)` } : actor;
  }

  /** Purge quotidienne : le journal est conservé 12 mois. */
  @Cron(CronExpression.EVERY_DAY_AT_2AM)
  async purge(now = new Date()): Promise<number> {
    const { count } = await this.prisma.auditLog.deleteMany({
      where: {
        at: { lt: new Date(now.getTime() - AUDIT_RETENTION_DAYS * 86400_000) },
      },
    });
    return count;
  }
}
