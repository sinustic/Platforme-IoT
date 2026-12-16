import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type {
  BillingMode,
  Plan,
  UsageStatement,
} from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  isOver,
  parsePeriod,
  periodOf,
  previousPeriod,
  type Period,
} from './period.js';
import { charges, NO_PRICING, type Charges, type Pricing } from './pricing.js';

/** Usage d'un espace (l'espace principal ou l'un de ses sous-espaces) sur le mois. */
export interface SpaceUsage {
  tenantId: string;
  slug: string;
  name: string;
  declaredDevices: number;
  /** Objets non désactivés par le client. */
  enabledDevices: number;
  activeDevices: number;
  /** Objets facturés selon le mode de comptage de l'offre. */
  billedDevices: number;
  messages: number;
}

/** Usage d'un espace principal, sous-espaces compris, et son montant. */
export interface UsageReport {
  tenantId: string | null;
  slug: string;
  name: string;
  month: string;
  /** false : relevé clôturé, figé pour la facture. true : chiffres en cours. */
  provisional: boolean;
  closedAt: Date | null;
  plan: ({ code: string; name: string } & Pricing) | null;
  /** ACTIVE : objets qui ont émis dans le mois. REGISTERED : objets non désactivés. */
  billingMode: BillingMode;
  declaredDevices: number;
  enabledDevices: number;
  activeDevices: number;
  billedDevices: number;
  messages: number;
  smsPlatform: number;
  charges: Charges;
  currency: 'XOF';
  spaces: SpaceUsage[];
}

interface Root {
  id: string;
  slug: string;
  name: string;
  plan: Plan | null;
}

@Injectable()
export class UsageService {
  private readonly log = new Logger(UsageService.name);

  constructor(private readonly prisma: PrismaService) {}

  period(month?: string): Period {
    if (!month) return periodOf(new Date());
    const p = parsePeriod(month);
    if (!p) throw new BadRequestException('month : AAAA-MM attendu');
    return p;
  }

  /** Usage d'un espace principal : relevé clôturé s'il existe, sinon calcul en cours. */
  async forTenant(tenantId: string, month?: string): Promise<UsageReport> {
    const root = await this.root(tenantId);
    const period = this.period(month);
    const closed = await this.prisma.usageStatement.findUnique({
      where: { tenantId_period: { tenantId, period: period.start } },
    });
    if (closed) return fromStatement(closed, period);
    const [report] = await this.measure(period, [root]);
    return report;
  }

  /** Relevés clôturés d'un espace, du plus récent au plus ancien. */
  async history(tenantId: string) {
    await this.root(tenantId);
    const rows = await this.prisma.usageStatement.findMany({
      where: { tenantId },
      orderBy: { period: 'desc' },
      take: 24,
    });
    return rows.map((s) => fromStatement(s, periodOf(s.period)));
  }

  /** Tous les espaces principaux pour un mois (opérateur de la plateforme). */
  async all(month?: string): Promise<UsageReport[]> {
    const period = this.period(month);
    const closed = await this.prisma.usageStatement.findMany({
      where: { period: period.start },
    });
    const done = new Set(closed.map((s) => s.tenantId));
    const roots = await this.roots();
    const open = roots.filter((r) => !done.has(r.id));
    const live = await this.measure(period, open);
    return [...closed.map((s) => fromStatement(s, period)), ...live].sort(
      (a, b) => a.name.localeCompare(b.name, 'fr'),
    );
  }

  /**
   * Fige les relevés d'un mois terminé pour les espaces qui n'en ont pas
   * encore. Sans effet sur les relevés déjà clôturés.
   */
  async close(month: string): Promise<{ month: string; closed: number }> {
    const period = this.period(month);
    if (!isOver(period))
      throw new ConflictException('seul un mois terminé peut être clôturé');
    const existing = await this.prisma.usageStatement.findMany({
      where: { period: period.start },
      select: { tenantId: true },
    });
    const done = new Set(existing.map((s) => s.tenantId));
    const roots = (await this.roots()).filter((r) => !done.has(r.id));
    const reports = await this.measure(period, roots);
    const result = await this.prisma.usageStatement.createMany({
      data: reports.map((r) => ({
        tenantId: r.tenantId,
        tenantSlug: r.slug,
        tenantName: r.name,
        period: period.start,
        planCode: (r.plan?.code as Plan['code'] | undefined) ?? null,
        planName: r.plan?.name ?? null,
        billingMode: r.billingMode,
        enabledDevices: r.enabledDevices,
        billedDevices: r.billedDevices,
        ...(r.plan ? pricingOf(r.plan) : NO_PRICING),
        declaredDevices: r.declaredDevices,
        activeDevices: r.activeDevices,
        messages: r.messages,
        smsPlatform: r.smsPlatform,
        amount: r.charges.total,
        breakdown: r.spaces as object[],
      })),
      skipDuplicates: true,
    });
    return { month: period.key, closed: result.count };
  }

  /** Le 1er de chaque mois, clôture le mois précédent. */
  @Cron('0 30 0 1 * *', { name: 'usage-close', timeZone: 'UTC' })
  async closePreviousMonth() {
    const previous = previousPeriod(periodOf(new Date()));
    try {
      const { closed } = await this.close(previous.key);
      this.log.log(`relevés d'usage ${previous.key} : ${closed} clôturé(s)`);
    } catch (e) {
      this.log.error(`clôture ${previous.key} : ${(e as Error).message}`);
    }
  }

  // --- Calcul ---

  /** Compte l'usage de chaque espace principal, sous-espaces compris. */
  private async measure(period: Period, roots: Root[]): Promise<UsageReport[]> {
    if (roots.length === 0) return [];
    const rootIds = roots.map((r) => r.id);
    const spaces = await this.prisma.tenant.findMany({
      where: { OR: [{ id: { in: rootIds } }, { parentId: { in: rootIds } }] },
      select: {
        id: true,
        slug: true,
        name: true,
        parentId: true,
        _count: {
          select: { devices: true },
        },
        devices: { where: { enabled: true }, select: { id: true } },
      },
      orderBy: { name: 'asc' },
    });
    const ids = spaces.map((s) => s.id);
    // Un objet est actif s'il a envoyé au moins un message dans le mois.
    const traffic = await this.prisma.$queryRaw<
      { tenant_id: string; active: number; messages: number }[]
    >`
      SELECT d.tenant_id, count(DISTINCT u.device_id)::int AS active, count(*)::int AS messages
      FROM uplinks u JOIN devices d ON d.id = u.device_id
      WHERE u.time >= ${period.start} AND u.time < ${period.end}
        AND d.tenant_id = ANY(${ids}::uuid[])
      GROUP BY d.tenant_id`;
    const sms = await this.prisma.$queryRaw<
      { tenant_id: string; sent: number }[]
    >`
      SELECT a.tenant_id, count(*)::int AS sent
      FROM notifications n JOIN alerts a ON a.id = n.alert_id
      WHERE n.channel = 'SMS' AND n.ok AND n.route = 'platform'
        AND n.sent_at >= ${period.start} AND n.sent_at < ${period.end}
        AND a.tenant_id = ANY(${ids}::uuid[])
      GROUP BY a.tenant_id`;
    const byTenant = new Map(traffic.map((t) => [t.tenant_id, t]));
    const smsByTenant = new Map(sms.map((s) => [s.tenant_id, s.sent]));

    return roots.map((root) => {
      const own = spaces
        .filter((s) => s.id === root.id || s.parentId === root.id)
        // L'espace principal d'abord, puis ses sous-espaces.
        .sort((a, b) => Number(!!a.parentId) - Number(!!b.parentId));
      const mode: BillingMode = root.plan?.billingMode ?? 'ACTIVE';
      const detail: SpaceUsage[] = own.map((s) => {
        const active = byTenant.get(s.id)?.active ?? 0;
        const enabled = s.devices.length;
        return {
          tenantId: s.id,
          slug: s.slug,
          name: s.name,
          declaredDevices: s._count.devices,
          enabledDevices: enabled,
          activeDevices: active,
          billedDevices: mode === 'REGISTERED' ? enabled : active,
          messages: byTenant.get(s.id)?.messages ?? 0,
        };
      });
      const sum = (f: (s: SpaceUsage) => number) =>
        detail.reduce((n, s) => n + f(s), 0);
      const smsPlatform = own.reduce(
        (n, s) => n + (smsByTenant.get(s.id) ?? 0),
        0,
      );
      const billedDevices = sum((s) => s.billedDevices);
      const pricing = root.plan ? pricingOf(root.plan) : NO_PRICING;
      return {
        tenantId: root.id,
        slug: root.slug,
        name: root.name,
        month: period.key,
        provisional: true,
        closedAt: null,
        plan: root.plan
          ? { code: root.plan.code, name: root.plan.name, ...pricing }
          : null,
        billingMode: mode,
        declaredDevices: sum((s) => s.declaredDevices),
        enabledDevices: sum((s) => s.enabledDevices),
        activeDevices: sum((s) => s.activeDevices),
        billedDevices,
        messages: sum((s) => s.messages),
        smsPlatform,
        charges: charges(pricing, { billedDevices, smsPlatform }),
        currency: 'XOF',
        spaces: detail,
      };
    });
  }

  private roots(): Promise<Root[]> {
    return this.prisma.tenant.findMany({
      where: { parentId: null },
      select: { id: true, slug: true, name: true, plan: true },
      orderBy: { name: 'asc' },
    });
  }

  private async root(tenantId: string): Promise<Root> {
    const t = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { id: true, slug: true, name: true, parentId: true, plan: true },
    });
    if (!t) throw new NotFoundException('locataire introuvable');
    if (t.parentId)
      throw new ConflictException(
        "un sous-espace est compté avec son espace parent : voir l'usage du parent",
      );
    return t;
  }
}

function pricingOf(p: Pricing): Pricing {
  return {
    pricePerDevice: p.pricePerDevice,
    monthlyFee: p.monthlyFee,
    smsIncluded: p.smsIncluded,
    smsPrice: p.smsPrice,
  };
}

function fromStatement(s: UsageStatement, period: Period): UsageReport {
  const pricing = pricingOf(s);
  return {
    tenantId: s.tenantId,
    slug: s.tenantSlug,
    name: s.tenantName,
    month: period.key,
    provisional: false,
    closedAt: s.closedAt,
    plan:
      s.planCode && s.planName
        ? { code: s.planCode, name: s.planName, ...pricing }
        : null,
    billingMode: s.billingMode,
    declaredDevices: s.declaredDevices,
    enabledDevices: s.enabledDevices,
    activeDevices: s.activeDevices,
    billedDevices: s.billedDevices,
    messages: s.messages,
    smsPlatform: s.smsPlatform,
    charges: charges(pricing, s),
    currency: 'XOF',
    spaces: s.breakdown as unknown as SpaceUsage[],
  };
}
