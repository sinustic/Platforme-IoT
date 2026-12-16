import { Injectable, NotFoundException } from '@nestjs/common';
import { once } from 'node:events';
import type { Writable } from 'node:stream';
import { PrismaService } from '../prisma/prisma.service.js';
import { RetentionService } from '../retention/retention.service.js';

const BATCH = 5000;

export interface ExportOptions {
  /** Ajoute les trames reçues (métadonnées radio, charge brute). */
  uplinks?: boolean;
}

interface MeasurementRow {
  time: Date;
  device_id: string;
  name: string;
  value_num: number | null;
  value_text: string | null;
  value_bool: boolean | null;
}

interface UplinkRow {
  time: Date;
  message_id: string;
  device_id: string;
  received_at: Date;
  protocol: string;
  transport: unknown;
  raw_payload: string | null;
}

/**
 * Export JSON complet d'un espace (portabilité des données) : configuration,
 * membres, objets, règles et historique d'alertes, intégrations (sans secrets),
 * journal d'audit et mesures. Le document est écrit au fil de l'eau : les
 * mesures sont lues par lots, sans tout charger en mémoire.
 */
@Injectable()
export class TenantExportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly retention: RetentionService,
  ) {}

  async tenantName(tenantId: string) {
    const t = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { slug: true },
    });
    if (!t) throw new NotFoundException('locataire introuvable');
    return t.slug;
  }

  async write(out: Writable, tenantId: string, opts: ExportOptions = {}) {
    const p = this.prisma;
    const w = async (s: string) => {
      if (!out.write(s)) await once(out, 'drain');
    };
    const field = async (name: string, value: unknown, first = false) =>
      w(
        `${first ? '' : ',\n'}${JSON.stringify(name)}: ${JSON.stringify(value)}`,
      );

    const tenant = await p.tenant.findUniqueOrThrow({
      where: { id: tenantId },
      select: {
        id: true,
        slug: true,
        name: true,
        parentId: true,
        maxDevices: true,
        maxSubtenants: true,
        smsMode: true,
        smsQuotaMonthly: true,
        createdAt: true,
      },
    });

    await w('{\n');
    await field('format', 'sinusiot-export', true);
    await field('version', 1);
    await field('exportedAt', new Date());
    await field('tenant', tenant);
    await field(
      'subtenants',
      await p.tenant.findMany({
        where: { parentId: tenantId },
        select: {
          id: true,
          slug: true,
          name: true,
          maxDevices: true,
          createdAt: true,
        },
      }),
    );
    await field(
      'members',
      (
        await p.membership.findMany({
          where: { tenantId },
          include: { user: { select: { id: true, email: true, name: true } } },
        })
      ).map((m) => ({ ...m.user, role: m.role, since: m.createdAt })),
    );
    await field('projects', await p.project.findMany({ where: { tenantId } }));
    await field(
      'deviceProfiles',
      await p.deviceProfile.findMany({ where: { tenantId } }),
    );
    const devices = await p.device.findMany({
      where: { tenantId },
      orderBy: { createdAt: 'asc' },
    });
    await field('devices', devices);
    await field(
      'alertRules',
      await p.alertRule.findMany({ where: { tenantId } }),
    );
    await field(
      'alerts',
      await p.alert.findMany({
        where: { tenantId },
        include: { notifications: true },
        orderBy: { openedAt: 'asc' },
      }),
    );
    await field(
      'webhooks',
      await p.webhook.findMany({
        where: { tenantId },
        omit: { secret: true },
      }),
    );
    await field(
      'apiKeys',
      await p.apiKey.findMany({ where: { tenantId }, omit: { keyHash: true } }),
    );
    await field(
      'oauthClients',
      await p.oAuthClient.findMany({
        where: { tenantId },
        omit: { secretHash: true },
      }),
    );
    await field(
      'mqttCredentials',
      await p.mqttCredential.findMany({ where: { tenantId } }),
    );
    await field('retention', await this.retention.effective(tenantId));
    await field(
      'auditLog',
      await p.auditLog.findMany({
        where: { tenantId },
        orderBy: { at: 'asc' },
      }),
    );

    const ids = devices.map((d) => d.id);
    await w(',\n"measurements": [');
    let first = true;
    for await (const batch of this.measurements(ids)) {
      for (const m of batch) {
        await w(
          (first ? '\n' : ',\n') +
            JSON.stringify({
              time: m.time,
              deviceId: m.device_id,
              name: m.name,
              value: m.value_num ?? m.value_bool ?? m.value_text,
            }),
        );
        first = false;
      }
    }
    await w('\n]');

    if (opts.uplinks) {
      await w(',\n"uplinks": [');
      first = true;
      for await (const batch of this.uplinks(ids)) {
        for (const u of batch) {
          await w(
            (first ? '\n' : ',\n') +
              JSON.stringify({
                time: u.time,
                messageId: u.message_id,
                deviceId: u.device_id,
                receivedAt: u.received_at,
                protocol: u.protocol,
                transport: u.transport,
                rawPayload: u.raw_payload,
              }),
          );
          first = false;
        }
      }
      await w('\n]');
    }
    await w('\n}\n');
  }

  /** Mesures par lots, triées, pagination par clé (time, device_id, name). */
  private async *measurements(ids: string[]) {
    if (!ids.length) return;
    let after: MeasurementRow | null = null;
    for (;;) {
      const rows: MeasurementRow[] = after
        ? await this.prisma.$queryRaw`
            SELECT time, device_id, name, value_num, value_text, value_bool
            FROM measurements
            WHERE device_id = ANY(${ids}::uuid[])
              AND (time, device_id, name) > (${after.time}, ${after.device_id}::uuid, ${after.name})
            ORDER BY time, device_id, name LIMIT ${BATCH}`
        : await this.prisma.$queryRaw`
            SELECT time, device_id, name, value_num, value_text, value_bool
            FROM measurements
            WHERE device_id = ANY(${ids}::uuid[])
            ORDER BY time, device_id, name LIMIT ${BATCH}`;
      if (!rows.length) return;
      yield rows;
      if (rows.length < BATCH) return;
      after = rows[rows.length - 1];
    }
  }

  private async *uplinks(ids: string[]) {
    if (!ids.length) return;
    let after: UplinkRow | null = null;
    for (;;) {
      const rows: UplinkRow[] = after
        ? await this.prisma.$queryRaw`
            SELECT time, message_id, device_id, received_at, protocol, transport, raw_payload
            FROM uplinks
            WHERE device_id = ANY(${ids}::uuid[])
              AND (time, message_id) > (${after.time}, ${after.message_id})
            ORDER BY time, message_id LIMIT ${BATCH}`
        : await this.prisma.$queryRaw`
            SELECT time, message_id, device_id, received_at, protocol, transport, raw_payload
            FROM uplinks
            WHERE device_id = ANY(${ids}::uuid[])
            ORDER BY time, message_id LIMIT ${BATCH}`;
      if (!rows.length) return;
      yield rows;
      if (rows.length < BATCH) return;
      after = rows[rows.length - 1];
    }
  }
}
