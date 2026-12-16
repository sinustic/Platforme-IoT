import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { AUDIT_RETENTION_DAYS } from '../audit/audit.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

export interface CategoryDef {
  key: string;
  label: string;
  description: string;
  /** Durée par défaut de la plateforme (surchargée par la variable `env`). */
  defaultDays: number;
  env?: string;
  min: number;
  max: number;
  /** Réglable par l'administrateur de l'espace. */
  editable: boolean;
}

/** Catégories de données et bornes de conservation, en jours. */
export const CATEGORIES: CategoryDef[] = [
  {
    key: 'measurements',
    label: 'Mesures',
    description: 'Valeurs datées remontées par les objets (courbes, exports).',
    defaultDays: 730,
    env: 'RETENTION_MEASUREMENTS_DAYS',
    min: 30,
    max: 3650,
    editable: true,
  },
  {
    key: 'uplinks',
    label: 'Trames reçues',
    description: 'Messages bruts et métadonnées radio (passerelle, RSSI, SNR).',
    defaultDays: 180,
    env: 'RETENTION_UPLINKS_DAYS',
    min: 7,
    max: 730,
    editable: true,
  },
  {
    key: 'alerts',
    label: 'Alertes résolues',
    description:
      'Historique des alertes terminées et des SMS ou e-mails envoyés.',
    defaultDays: 730,
    env: 'RETENTION_ALERTS_DAYS',
    min: 90,
    max: 3650,
    editable: true,
  },
  {
    key: 'webhookDeliveries',
    label: 'Journal des webhooks',
    description: 'Envois vers vos applications et leurs réponses.',
    defaultDays: 30,
    min: 30,
    max: 30,
    editable: false,
  },
  {
    key: 'audit',
    label: 'Journal d’audit',
    description:
      'Actions d’administration et connexions. Durée fixée par la plateforme.',
    defaultDays: AUDIT_RETENTION_DAYS,
    min: AUDIT_RETENTION_DAYS,
    max: AUDIT_RETENTION_DAYS,
    editable: false,
  },
];

export function platformDefault(def: CategoryDef): number {
  const v = def.env ? Number(process.env[def.env]) : NaN;
  if (Number.isInteger(v) && v >= def.min && v <= def.max) return v;
  return def.defaultDays;
}

export type RetentionPatch = Record<string, number | null>;

/** Vérifie une demande de modification ; renvoie les erreurs lisibles. */
export function validatePatch(patch: RetentionPatch): string[] {
  const errors: string[] = [];
  for (const [key, days] of Object.entries(patch)) {
    const def = CATEGORIES.find((c) => c.key === key);
    if (!def) errors.push(`catégorie inconnue : ${key}`);
    else if (!def.editable)
      errors.push(`${def.label} : durée fixée par la plateforme`);
    else if (
      days !== null &&
      (!Number.isInteger(days) || days < def.min || days > def.max)
    )
      errors.push(`${def.label} : entre ${def.min} et ${def.max} jours`);
  }
  return errors;
}

/**
 * Durées de conservation par catégorie de données : défaut de la plateforme,
 * ajustable par espace dans des bornes. Purge quotidienne à 3 h.
 */
@Injectable()
export class RetentionService {
  private readonly log = new Logger(RetentionService.name);

  constructor(private readonly prisma: PrismaService) {}

  async describe(tenantId: string) {
    const rows = await this.prisma.retentionSetting.findMany({
      where: { tenantId },
    });
    const own = new Map(rows.map((r) => [r.category, r.days]));
    return CATEGORIES.map((def) => {
      const defaultDays = platformDefault(def);
      const custom = def.editable ? (own.get(def.key) ?? null) : null;
      return {
        category: def.key,
        label: def.label,
        description: def.description,
        days: custom ?? defaultDays,
        defaultDays,
        custom: custom !== null,
        min: def.min,
        max: def.max,
        editable: def.editable,
      };
    });
  }

  /** `null` rétablit la durée par défaut de la plateforme. */
  async update(tenantId: string, patch: RetentionPatch) {
    const errors = validatePatch(patch);
    if (errors.length) throw new BadRequestException(errors);
    await this.prisma.$transaction(
      Object.entries(patch).map(([category, days]) =>
        days === null
          ? this.prisma.retentionSetting.deleteMany({
              where: { tenantId, category },
            })
          : this.prisma.retentionSetting.upsert({
              where: { tenantId_category: { tenantId, category } },
              create: { tenantId, category, days },
              update: { days },
            }),
      ),
    );
    return this.describe(tenantId);
  }

  /** Durées effectives d'un espace : catégorie → jours. */
  async effective(tenantId: string): Promise<Record<string, number>> {
    const list = await this.describe(tenantId);
    return Object.fromEntries(list.map((c) => [c.category, c.days]));
  }

  @Cron(CronExpression.EVERY_DAY_AT_3AM)
  async purgeAll(now = new Date()) {
    const tenants = await this.prisma.tenant.findMany({ select: { id: true } });
    const total = { measurements: 0, uplinks: 0, alerts: 0 };
    for (const t of tenants) {
      try {
        const n = await this.purgeTenant(t.id, now);
        total.measurements += n.measurements;
        total.uplinks += n.uplinks;
        total.alerts += n.alerts;
      } catch (e) {
        this.log.error(`purge de l'espace ${t.id} : ${String(e)}`);
      }
    }
    this.log.log(
      `purge : ${total.measurements} mesures, ${total.uplinks} trames, ${total.alerts} alertes supprimées`,
    );
    return total;
  }

  async purgeTenant(tenantId: string, now = new Date()) {
    const days = await this.effective(tenantId);
    const cutoff = (d: number) => new Date(now.getTime() - d * 86400_000);
    const measurements = await this.prisma.$executeRaw`
      DELETE FROM measurements
      WHERE device_id IN (SELECT id FROM devices WHERE tenant_id = ${tenantId}::uuid)
        AND time < ${cutoff(days.measurements)}`;
    const uplinks = await this.prisma.$executeRaw`
      DELETE FROM uplinks
      WHERE device_id IN (SELECT id FROM devices WHERE tenant_id = ${tenantId}::uuid)
        AND time < ${cutoff(days.uplinks)}`;
    const { count: alerts } = await this.prisma.alert.deleteMany({
      where: {
        tenantId,
        status: 'RESOLVED',
        resolvedAt: { lt: cutoff(days.alerts) },
      },
    });
    return { measurements, uplinks, alerts };
  }
}
