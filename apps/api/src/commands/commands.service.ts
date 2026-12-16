import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import {
  Prisma,
  type CommandStatus,
  type CommandTemplate,
  type Device,
  type DeviceCommand,
} from '../generated/prisma/client.js';
import {
  DownlinkEvents,
  type DownlinkEvent,
} from '../ingest/downlink-events.js';
import { MqttClientService } from '../mqtt/mqtt-client.service.js';
import { directDownTopic } from '../mqtt/topics.js';
import { LorawanDevicesService } from '../network-servers/lorawan-devices.service.js';
import { BadGatewayError } from '../network-servers/network-servers.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  buildPayload,
  checkParam,
  normalizeHex,
  PayloadError,
  type CommandParam,
} from './payload.js';

/** Durée de vie par défaut d'un ordre en file, et maximum autorisé. */
export const DEFAULT_TTL_MINUTES = 24 * 60;
export const MAX_TTL_MINUTES = 7 * 24 * 60;
/** Ordres en attente au plus par objet. */
export const MAX_PENDING_PER_DEVICE = 20;

const PENDING: CommandStatus[] = ['QUEUED', 'SENT'];

export interface TemplateInput {
  name: string;
  description?: string | null;
  fPort: number;
  payloadHex: string;
  confirmed?: boolean;
  param?: CommandParam | null;
}

export interface SendInput {
  templateId?: string;
  value?: number | null;
  fPort?: number;
  payloadHex?: string;
  confirmed?: boolean;
  ttlMinutes?: number;
}

export interface Author {
  userId?: string;
  apiKeyId?: string;
}

/**
 * Ordres envoyés aux objets (downlink). Un objet LoRaWAN reçoit l'ordre par
 * la file du serveur réseau : un objet de classe A le reçoit juste après
 * son prochain message. Un objet en envoi direct le reçoit sur MQTT
 * (`sinusiot/{slug}/down/{id}`) ou le lit par l'API, puis en accuse réception.
 */
@Injectable()
export class CommandsService implements OnModuleInit {
  private readonly logger = new Logger(CommandsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly lorawan: LorawanDevicesService,
    private readonly mqtt: MqttClientService,
    private readonly events: DownlinkEvents,
  ) {}

  onModuleInit() {
    this.events.on((e) => this.onEvent(e));
  }

  // --- Modèles d'ordres ---

  listTemplates(tenantId: string) {
    return this.prisma.commandTemplate.findMany({
      where: { tenantId },
      orderBy: { name: 'asc' },
    });
  }

  private templateData(input: TemplateInput) {
    try {
      const payloadHex = normalizeHex(input.payloadHex);
      if (input.param) checkParam(input.param);
      if (!input.param && payloadHex === '')
        throw new PayloadError(
          'charge vide : donner des octets ou un paramètre',
        );
      return {
        name: input.name.trim(),
        description: input.description?.trim() || null,
        fPort: input.fPort,
        payloadHex,
        confirmed: input.confirmed ?? false,
        param: (input.param ?? undefined) as Prisma.InputJsonValue | undefined,
      };
    } catch (e) {
      if (e instanceof PayloadError) throw new BadRequestException(e.message);
      throw e;
    }
  }

  async createTemplate(tenantId: string, input: TemplateInput) {
    const data = this.templateData(input);
    try {
      return await this.prisma.commandTemplate.create({
        data: { ...data, tenantId },
      });
    } catch (e) {
      throw this.duplicate(e);
    }
  }

  async updateTemplate(id: string, input: TemplateInput) {
    const data = this.templateData(input);
    try {
      return await this.prisma.commandTemplate.update({
        where: { id },
        data: { ...data, param: data.param ?? Prisma.DbNull },
      });
    } catch (e) {
      throw this.duplicate(e);
    }
  }

  private duplicate(e: unknown) {
    if ((e as { code?: string }).code === 'P2002')
      return new ConflictException('un modèle porte déjà ce nom');
    return e;
  }

  async deleteTemplate(id: string) {
    await this.prisma.commandTemplate.delete({ where: { id } });
  }

  async templateTenant(id: string): Promise<string> {
    const t = await this.prisma.commandTemplate.findUnique({ where: { id } });
    if (!t) throw new NotFoundException('modèle d’ordre introuvable');
    return t.tenantId;
  }

  // --- Ordres ---

  /** Moyen d'envoi selon la source de l'objet. */
  transportOf(device: Device): 'lorawan' | 'direct' {
    if (device.source === 'chirpstack') return 'lorawan';
    if (device.source === 'direct') return 'direct';
    throw new ConflictException(
      'ordres non pris en charge pour un objet d’un serveur réseau tiers : les envoyer depuis ce serveur',
    );
  }

  async send(device: Device, input: SendInput, author: Author) {
    const transport = this.transportOf(device);
    if (!device.enabled)
      throw new ConflictException('objet désactivé : ordre refusé');

    let template: CommandTemplate | null = null;
    let payloadHex: string;
    let fPort: number;
    let confirmed: boolean;
    try {
      if (input.templateId) {
        template = await this.prisma.commandTemplate.findFirst({
          where: { id: input.templateId, tenantId: device.tenantId },
        });
        if (!template)
          throw new BadRequestException(
            'modèle d’ordre inconnu dans cet espace',
          );
        payloadHex = buildPayload(
          {
            payloadHex: template.payloadHex,
            param: template.param as CommandParam | null,
          },
          input.value,
        );
        fPort = template.fPort;
        confirmed = template.confirmed;
      } else {
        if (input.fPort === undefined || input.payloadHex === undefined)
          throw new BadRequestException(
            'ordre libre : fPort et payloadHex sont attendus (ou un modèle)',
          );
        payloadHex = normalizeHex(input.payloadHex);
        if (payloadHex === '')
          throw new BadRequestException('ordre libre : charge vide');
        fPort = input.fPort;
        confirmed = input.confirmed ?? false;
      }
    } catch (e) {
      if (e instanceof PayloadError) throw new BadRequestException(e.message);
      throw e;
    }
    // En envoi direct, l'objet accuse toujours réception : c'est ce qui
    // retire l'ordre de sa file.
    if (transport === 'direct') confirmed = true;

    await this.expireStale({ deviceId: device.id });
    const pending = await this.prisma.deviceCommand.count({
      where: { deviceId: device.id, status: 'QUEUED' },
    });
    if (pending >= MAX_PENDING_PER_DEVICE)
      throw new ConflictException(
        `file pleine : ${MAX_PENDING_PER_DEVICE} ordres attendent déjà l’objet`,
      );

    const expiresAt = new Date(
      Date.now() + (input.ttlMinutes ?? DEFAULT_TTL_MINUTES) * 60_000,
    );
    const base = {
      tenantId: device.tenantId,
      deviceId: device.id,
      templateId: template?.id ?? null,
      label: template?.name ?? 'Ordre libre',
      value: template?.param ? (input.value ?? null) : null,
      transport,
      fPort,
      payloadHex,
      confirmed,
      expiresAt,
      createdById: author.userId ?? null,
      apiKeyId: author.apiKeyId ?? null,
    };

    if (transport === 'lorawan') {
      const ctx = await this.lorawan.context(device.tenantId);
      if (!ctx)
        throw new ConflictException(
          'espace non raccordé au réseau LoRaWAN : l’opérateur de la plateforme doit le raccorder',
        );
      let externalId: string;
      try {
        externalId = await ctx.driver.enqueueDownlink({
          devEui: device.externalId,
          fPort,
          data: Buffer.from(payloadHex, 'hex'),
          confirmed,
          expiresAt,
        });
      } catch (e) {
        if (e instanceof HttpException) throw e;
        // L'échec reste dans l'historique de l'objet.
        await this.prisma.deviceCommand.create({
          data: { ...base, status: 'FAILED', error: (e as Error).message },
        });
        throw new BadGatewayError((e as Error).message);
      }
      const row = await this.prisma.deviceCommand.create({
        data: { ...base, externalId },
      });
      return this.view(row);
    }

    let row = await this.prisma.deviceCommand.create({ data: base });
    row = await this.publishDirect(device, row);
    return this.view(row);
  }

  /** Publie l'ordre sur MQTT ; sans broker, l'objet le lira par l'API. */
  private async publishDirect(device: Device, row: DeviceCommand) {
    if (!this.mqtt.enabled) return row;
    const tenant = await this.prisma.tenant.findUniqueOrThrow({
      where: { id: device.tenantId },
      select: { slug: true },
    });
    try {
      await this.mqtt.publish(
        directDownTopic(tenant.slug, device.externalId),
        JSON.stringify(this.wire(row)),
      );
    } catch (e) {
      this.logger.warn(`ordre ${row.id} non publié : ${(e as Error).message}`);
      return row;
    }
    return this.prisma.deviceCommand.update({
      where: { id: row.id },
      data: { status: 'SENT', sentAt: new Date(), updatedAt: new Date() },
    });
  }

  /** Ce que reçoit un objet en envoi direct. */
  private wire(c: DeviceCommand) {
    return {
      id: c.id,
      name: c.label,
      fPort: c.fPort,
      payloadHex: c.payloadHex,
      value: c.value,
      expiresAt: c.expiresAt,
    };
  }

  private view(c: DeviceCommand & { template?: unknown }) {
    const { externalId: _e, template: _t, ...rest } = c;
    return { ...rest, viaApiKey: c.apiKeyId !== null };
  }

  /** Marque expirés les ordres restés en attente après leur échéance. */
  private async expireStale(where: Prisma.DeviceCommandWhereInput) {
    const now = new Date();
    await this.prisma.deviceCommand.updateMany({
      where: {
        ...where,
        expiresAt: { lt: now },
        OR: [
          { status: 'QUEUED' },
          // En direct, un ordre lu mais sans accusé expire aussi.
          { status: 'SENT', transport: 'direct' },
        ],
      },
      data: {
        status: 'EXPIRED',
        error: 'pas d’accusé de l’objet avant l’échéance',
        updatedAt: now,
      },
    });
  }

  async list(deviceId: string, limit = 50) {
    await this.expireStale({ deviceId });
    const rows = await this.prisma.deviceCommand.findMany({
      where: { deviceId },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    const userIds = [
      ...new Set(rows.map((r) => r.createdById).filter((x) => x !== null)),
    ];
    const users = await this.prisma.user.findMany({
      where: { id: { in: userIds } },
      select: { id: true, name: true },
    });
    const names = new Map(users.map((u) => [u.id, u.name]));
    return rows.map((r) => ({
      ...this.view(r),
      createdByName: r.createdById ? (names.get(r.createdById) ?? null) : null,
    }));
  }

  async get(id: string) {
    const row = await this.load(id);
    await this.expireStale({ id });
    return this.view(await this.load(row.id));
  }

  private async load(id: string) {
    const c = await this.prisma.deviceCommand.findUnique({ where: { id } });
    if (!c) throw new NotFoundException('ordre introuvable');
    return c;
  }

  async deviceOf(id: string): Promise<string> {
    return (await this.load(id)).deviceId;
  }

  /**
   * Vide la file de l'objet : les ordres pas encore partis sont annulés.
   * Le serveur réseau ne sait retirer qu'une file entière.
   */
  async cancelPending(device: Device) {
    const transport = this.transportOf(device);
    if (transport === 'lorawan') {
      const ctx = await this.lorawan.context(device.tenantId);
      if (ctx) {
        try {
          await ctx.driver.flushDownlinks(device.externalId);
        } catch (e) {
          throw new BadGatewayError((e as Error).message);
        }
      }
    }
    const now = new Date();
    const { count } = await this.prisma.deviceCommand.updateMany({
      where: {
        deviceId: device.id,
        status: { in: transport === 'direct' ? PENDING : ['QUEUED'] },
      },
      data: { status: 'CANCELLED', updatedAt: now },
    });
    return { cancelled: count };
  }

  /**
   * Ordres qu'un objet en envoi direct doit exécuter (lecture par l'API, pour
   * un objet sans MQTT). Ils restent servis jusqu'à l'accusé de l'objet.
   */
  async pendingFor(device: Device) {
    if (this.transportOf(device) !== 'direct')
      throw new ConflictException(
        'réservé aux objets en envoi direct : un objet LoRaWAN reçoit ses ordres par le réseau',
      );
    await this.expireStale({ deviceId: device.id });
    const rows = await this.prisma.deviceCommand.findMany({
      where: { deviceId: device.id, status: { in: PENDING } },
      orderBy: { createdAt: 'asc' },
    });
    const now = new Date();
    const fresh = rows.filter((r) => r.status === 'QUEUED').map((r) => r.id);
    if (fresh.length)
      await this.prisma.deviceCommand.updateMany({
        where: { id: { in: fresh }, status: 'QUEUED' },
        data: { status: 'SENT', sentAt: now, updatedAt: now },
      });
    return rows.map((r) => this.wire(r));
  }

  /** Accusé d'un objet en envoi direct. false : ordre inconnu ou déjà clos. */
  async acknowledge(
    deviceId: string,
    commandId: string,
    ok: boolean,
    error?: string | null,
  ): Promise<boolean> {
    const now = new Date();
    const { count } = await this.prisma.deviceCommand.updateMany({
      where: {
        id: commandId,
        deviceId,
        transport: 'direct',
        status: { in: PENDING },
      },
      data: ok
        ? { status: 'DELIVERED', deliveredAt: now, updatedAt: now }
        : {
            status: 'FAILED',
            error: (error || 'refusé par l’objet').slice(0, 500),
            updatedAt: now,
          },
    });
    return count > 0;
  }

  // --- Événements ---

  private async onEvent(e: DownlinkEvent): Promise<boolean> {
    if (e.kind === 'direct-ack') return this.onDirectAck(e);
    return this.onChirpstack(e.event, e.body);
  }

  private async onDirectAck(e: {
    tenantId: string;
    deviceId: string;
    body: unknown;
  }): Promise<boolean> {
    const b = e.body as { id?: unknown; ok?: unknown; error?: unknown };
    if (typeof b?.id !== 'string' || !UUID.test(b.id)) return false;
    const device = await this.prisma.device.findUnique({
      where: {
        source_externalId: { source: 'direct', externalId: e.deviceId },
      },
      select: { id: true, tenantId: true },
    });
    if (!device || device.tenantId !== e.tenantId) return false;
    return this.acknowledge(
      device.id,
      b.id,
      b.ok !== false,
      typeof b.error === 'string' ? b.error : null,
    );
  }

  /** txack : émis par une passerelle ; ack : accusé (ou non) de l'objet ; log : erreur. */
  private async onChirpstack(
    event: 'txack' | 'ack' | 'log',
    body: unknown,
  ): Promise<boolean> {
    const b = (body ?? {}) as {
      time?: string;
      deviceInfo?: { devEui?: string };
      queueItemId?: string;
      acknowledged?: boolean;
      level?: string;
      code?: string;
      description?: string;
      context?: Record<string, string>;
    };
    const queueItemId =
      event === 'log'
        ? (b.context?.queue_item_id ?? b.context?.queueItemId)
        : b.queueItemId;
    const devEui = b.deviceInfo?.devEui?.toLowerCase();
    if (!queueItemId || !devEui) return false;
    const cmd = await this.prisma.deviceCommand.findFirst({
      where: {
        externalId: queueItemId,
        transport: 'lorawan',
        device: { source: 'chirpstack', externalId: devEui },
      },
    });
    if (!cmd) return false;
    const parsed = b.time ? new Date(b.time) : new Date();
    const at = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
    const now = new Date();

    let data: Prisma.DeviceCommandUpdateInput | null = null;
    if (event === 'txack') {
      if (cmd.status === 'QUEUED')
        data = { status: 'SENT', sentAt: at, updatedAt: now };
    } else if (event === 'ack') {
      if (cmd.status === 'QUEUED' || cmd.status === 'SENT')
        // Champ absent du JSON quand il vaut false.
        data =
          b.acknowledged === true
            ? {
                status: 'DELIVERED',
                deliveredAt: at,
                sentAt: cmd.sentAt ?? at,
                updatedAt: now,
              }
            : {
                status: 'FAILED',
                error: 'pas d’accusé de réception de l’objet',
                updatedAt: now,
              };
    } else if (cmd.status === 'QUEUED' || cmd.status === 'SENT') {
      if (b.code === 'EXPIRED')
        data = {
          status: 'EXPIRED',
          error: 'échéance passée avant l’envoi',
          updatedAt: now,
        };
      else if (b.level === 'ERROR')
        data = {
          status: 'FAILED',
          error: `${b.code ?? 'erreur'} : ${b.description ?? ''}`.slice(0, 500),
          updatedAt: now,
        };
    }
    if (data)
      await this.prisma.deviceCommand.update({ where: { id: cmd.id }, data });
    return true;
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
