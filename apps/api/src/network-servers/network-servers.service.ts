import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import type { NetworkServer } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { mask, open, seal } from '../sms/secret-box.js';
import type {
  CreateNetworkServerDto,
  UpdateNetworkServerDto,
} from './network-server.dto.js';
import { NetworkDrivers, type NetworkDriver } from './network-driver.js';

/** Champs publics d'un serveur réseau (la clé n'en fait pas partie). */
const PUBLIC = {
  id: true,
  name: true,
  kind: true,
  apiUrl: true,
  apiToken: true,
  isDefault: true,
  lastCheckAt: true,
  lastError: true,
  createdAt: true,
  _count: { select: { links: true } },
} as const;

/**
 * Serveurs réseau LoRaWAN raccordés, et correspondance des espaces SinusIoT
 * avec leurs locataires et applications (voir integration-chirpstack.md).
 */
@Injectable()
export class NetworkServersService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Serveurs réseau');
  /** Connexions ouvertes, par serveur, refaites si le serveur a changé. */
  private readonly drivers = new Map<
    string,
    { updatedAt: number; driver: NetworkDriver }
  >();
  /** Serveur par défaut, pour la supervision des passerelles (accès synchrone). */
  private current: NetworkDriver | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly factory: NetworkDrivers,
  ) {}

  /**
   * Au premier démarrage, CHIRPSTACK_API_URL et CHIRPSTACK_API_TOKEN créent le
   * serveur par défaut. Ensuite, les serveurs se gèrent par l'API.
   */
  async onModuleInit() {
    const url = process.env.CHIRPSTACK_API_URL;
    const token = process.env.CHIRPSTACK_API_TOKEN;
    if (url && token && (await this.prisma.networkServer.count()) === 0) {
      await this.prisma.networkServer.create({
        data: {
          name: 'ChirpStack',
          apiUrl: url,
          apiToken: seal(token),
          isDefault: true,
        },
      });
      this.logger.log(
        `serveur par défaut créé depuis CHIRPSTACK_API_URL (${url})`,
      );
    }
    await this.refreshDefault();
  }

  onModuleDestroy() {
    for (const { driver } of this.drivers.values()) driver.close();
    this.drivers.clear();
  }

  /** Connexion au serveur par défaut, ou null s'il n'y en a pas. */
  defaultDriver(): NetworkDriver | null {
    return this.current;
  }

  /**
   * Serveur par défaut et locataire de ses passerelles, pour créer une
   * passerelle. Le locataire est créé au premier besoin.
   */
  async gatewayHome(): Promise<{ driver: NetworkDriver; tenantId: string }> {
    const server = await this.prisma.networkServer.findFirst({
      where: { isDefault: true },
    });
    if (!server) throw new ConflictException('aucun serveur réseau par défaut');
    const driver = this.driverFor(server);
    if (server.gatewayTenantId)
      return { driver, tenantId: server.gatewayTenantId };
    const tenantId = await this.remote(() =>
      driver.createGatewayTenant('Passerelles du réseau (SinusIoT)'),
    );
    await this.prisma.networkServer.update({
      where: { id: server.id },
      data: { gatewayTenantId: tenantId },
    });
    return { driver, tenantId };
  }

  private async refreshDefault() {
    const server = await this.prisma.networkServer.findFirst({
      where: { isDefault: true },
    });
    this.current = server ? this.driverFor(server) : null;
    if (!server)
      this.logger.warn(
        'aucun serveur réseau par défaut : supervision des passerelles en pause',
      );
  }

  driverFor(server: NetworkServer): NetworkDriver {
    const cached = this.drivers.get(server.id);
    const stamp = server.updatedAt.getTime();
    if (cached && cached.updatedAt === stamp) return cached.driver;
    cached?.driver.close();
    const driver = this.factory.open(server.apiUrl, open(server.apiToken));
    this.drivers.set(server.id, { updatedAt: stamp, driver });
    return driver;
  }

  private publicView<T extends { apiToken: string }>(s: T) {
    const { apiToken, ...rest } = s;
    return { ...rest, apiTokenHint: mask(open(apiToken)) };
  }

  private async load(id: string) {
    const s = await this.prisma.networkServer.findUnique({ where: { id } });
    if (!s) throw new NotFoundException('serveur réseau introuvable');
    return s;
  }

  // --- Serveurs ---

  async list() {
    const rows = await this.prisma.networkServer.findMany({
      select: PUBLIC,
      orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
    });
    return rows.map((r) => this.publicView(r));
  }

  async get(id: string) {
    const s = await this.prisma.networkServer.findUnique({
      where: { id },
      select: PUBLIC,
    });
    if (!s) throw new NotFoundException('serveur réseau introuvable');
    return this.publicView(s);
  }

  /** Vérifie l'accès avant d'enregistrer : une adresse ou une clé fausse est refusée. */
  private async probe(apiUrl: string, apiToken: string) {
    const driver = this.factory.open(apiUrl, apiToken);
    try {
      await driver.countTenants();
    } catch (e) {
      throw new BadRequestException(
        `serveur injoignable ou clé refusée : ${(e as Error).message}`,
      );
    } finally {
      driver.close();
    }
  }

  async create(dto: CreateNetworkServerDto) {
    if (
      await this.prisma.networkServer.findUnique({ where: { name: dto.name } })
    )
      throw new ConflictException(`le serveur ${dto.name} existe déjà`);
    await this.probe(dto.apiUrl, dto.apiToken);
    const first = (await this.prisma.networkServer.count()) === 0;
    const isDefault = first || dto.isDefault === true;
    const created = await this.prisma.$transaction(async (tx) => {
      if (isDefault)
        await tx.networkServer.updateMany({ data: { isDefault: false } });
      return tx.networkServer.create({
        data: {
          name: dto.name,
          apiUrl: dto.apiUrl,
          apiToken: seal(dto.apiToken),
          isDefault,
          lastCheckAt: new Date(),
        },
      });
    });
    await this.refreshDefault();
    return this.get(created.id);
  }

  async update(id: string, dto: UpdateNetworkServerDto) {
    const s = await this.load(id);
    if (dto.name && dto.name !== s.name) {
      if (
        await this.prisma.networkServer.findUnique({
          where: { name: dto.name },
        })
      )
        throw new ConflictException(`le serveur ${dto.name} existe déjà`);
    }
    const apiUrl = dto.apiUrl ?? s.apiUrl;
    const apiToken = dto.apiToken ?? open(s.apiToken);
    if (dto.apiUrl || dto.apiToken) await this.probe(apiUrl, apiToken);
    if (dto.isDefault === false && s.isDefault)
      throw new BadRequestException(
        'choisissez un autre serveur par défaut plutôt que de retirer celui-ci',
      );
    await this.prisma.$transaction(async (tx) => {
      if (dto.isDefault)
        await tx.networkServer.updateMany({ data: { isDefault: false } });
      await tx.networkServer.update({
        where: { id },
        data: {
          name: dto.name,
          apiUrl,
          apiToken: dto.apiToken ? seal(dto.apiToken) : undefined,
          isDefault: dto.isDefault || undefined,
        },
      });
    });
    await this.refreshDefault();
    return this.get(id);
  }

  async remove(id: string) {
    const s = await this.prisma.networkServer.findUnique({
      where: { id },
      include: { _count: { select: { links: true } } },
    });
    if (!s) throw new NotFoundException('serveur réseau introuvable');
    if (s._count.links > 0)
      throw new ConflictException(
        `${s._count.links} espace(s) raccordé(s) à ce serveur : détachez-les d'abord`,
      );
    await this.prisma.networkServer.delete({ where: { id } });
    this.drivers.get(id)?.driver.close();
    this.drivers.delete(id);
    if (s.isDefault) {
      const next = await this.prisma.networkServer.findFirst({
        orderBy: { createdAt: 'asc' },
      });
      if (next)
        await this.prisma.networkServer.update({
          where: { id: next.id },
          data: { isDefault: true },
        });
    }
    await this.refreshDefault();
  }

  /** Teste la connexion et garde le résultat. */
  async check(id: string) {
    const s = await this.load(id);
    let tenants: number | null = null;
    let error: string | null = null;
    try {
      tenants = await this.driverFor(s).countTenants();
    } catch (e) {
      error = (e as Error).message;
    }
    await this.prisma.networkServer.update({
      where: { id },
      data: { lastCheckAt: new Date(), lastError: error },
    });
    return { ok: !error, tenants, error };
  }

  /** Profils globaux du serveur, communs à tous les espaces. */
  async globalProfiles(id: string) {
    return this.driverFor(await this.load(id)).listDeviceProfiles();
  }

  // --- Raccordement des espaces ---

  /** État du raccordement d'un espace ; un sous-espace indique aussi celui de son parent. */
  async linkOf(tenantId: string) {
    const t = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      include: {
        networkLink: {
          include: { networkServer: { select: { id: true, name: true } } },
        },
        parent: {
          include: {
            networkLink: {
              include: { networkServer: { select: { id: true, name: true } } },
            },
          },
        },
      },
    });
    if (!t) throw new NotFoundException('locataire introuvable');
    const view = (l: NonNullable<typeof t.networkLink>) => ({
      networkServer: l.networkServer,
      externalTenantId: l.externalTenantId,
      externalApplicationId: l.externalApplicationId,
      createdAt: l.createdAt,
      driftCount: l.driftCount,
      reconciledAt: l.reconciledAt,
    });
    return {
      tenantId: t.id,
      isSubtenant: t.parentId !== null,
      linked: t.networkLink !== null,
      link: t.networkLink ? view(t.networkLink) : null,
      parentLinked: t.parent ? t.parent.networkLink !== null : null,
    };
  }

  /**
   * Raccorde un espace principal : un locataire sur le serveur réseau, une
   * application pour l'espace, puis une pour chacun de ses sous-espaces.
   */
  async linkTenant(tenantId: string, networkServerId?: string) {
    const t = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      include: {
        networkLink: true,
        subtenants: { include: { networkLink: true } },
      },
    });
    if (!t) throw new NotFoundException('locataire introuvable');
    if (t.parentId) return this.linkSubtenant(tenantId);
    if (t.networkLink) throw new ConflictException('espace déjà raccordé');
    const server = networkServerId
      ? await this.load(networkServerId)
      : await this.prisma.networkServer.findFirst({
          where: { isDefault: true },
        });
    if (!server)
      throw new BadRequestException(
        'aucun serveur réseau : ajoutez-en un d’abord',
      );
    const driver = this.driverFor(server);

    const externalTenantId = await this.remote(() =>
      driver.createTenant(`${t.name} (${t.slug})`, `Espace SinusIoT ${t.slug}`),
    );
    const externalApplicationId = await this.remote(() =>
      driver.createApplication(
        externalTenantId,
        t.name,
        `Espace SinusIoT ${t.slug}`,
      ),
    );
    await this.prisma.networkLink.create({
      data: {
        tenantId,
        networkServerId: server.id,
        externalTenantId,
        externalApplicationId,
      },
    });
    for (const sub of t.subtenants) {
      if (sub.networkLink) continue;
      await this.linkSubtenant(sub.id).catch((e: Error) =>
        this.logger.warn(`sous-espace ${sub.slug} non raccordé : ${e.message}`),
      );
    }
    return this.linkOf(tenantId);
  }

  /** Raccorde un sous-espace : une application dans le locataire de son parent. */
  async linkSubtenant(tenantId: string) {
    const t = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      include: {
        networkLink: true,
        parent: { include: { networkLink: true } },
      },
    });
    if (!t) throw new NotFoundException('locataire introuvable');
    if (!t.parent) throw new BadRequestException('pas un sous-espace');
    if (t.networkLink) throw new ConflictException('sous-espace déjà raccordé');
    const parentLink = t.parent.networkLink;
    if (!parentLink)
      throw new ConflictException(
        'raccordez d’abord l’espace parent au réseau',
      );
    const server = await this.load(parentLink.networkServerId);
    const externalApplicationId = await this.remote(() =>
      this.driverFor(server).createApplication(
        parentLink.externalTenantId,
        t.name,
        `Sous-espace SinusIoT ${t.slug}`,
      ),
    );
    await this.prisma.networkLink.create({
      data: {
        tenantId,
        networkServerId: server.id,
        externalTenantId: parentLink.externalTenantId,
        externalApplicationId,
      },
    });
    return this.linkOf(tenantId);
  }

  /**
   * Après la création d'un sous-espace : le raccorde si son parent l'est.
   * Un échec n'empêche pas la création ; le raccordement se refait ensuite.
   */
  async afterSubtenantCreated(tenantId: string, parentId: string) {
    const parentLink = await this.prisma.networkLink.findUnique({
      where: { tenantId: parentId },
    });
    if (!parentLink) return;
    await this.linkSubtenant(tenantId).catch((e: Error) =>
      this.logger.warn(`sous-espace ${tenantId} non raccordé : ${e.message}`),
    );
  }

  /**
   * Détache un espace (et ses sous-espaces) du serveur réseau dans SinusIoT.
   * Rien n'est supprimé dans le serveur réseau : objets et clés y restent.
   */
  async unlink(tenantId: string) {
    const t = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { id: true, parentId: true },
    });
    if (!t) throw new NotFoundException('locataire introuvable');
    const ids = t.parentId
      ? [t.id]
      : [
          t.id,
          ...(
            await this.prisma.tenant.findMany({
              where: { parentId: t.id },
              select: { id: true },
            })
          ).map((s) => s.id),
        ];
    const { count } = await this.prisma.networkLink.deleteMany({
      where: { tenantId: { in: ids } },
    });
    if (count === 0) throw new NotFoundException('espace non raccordé');
  }

  /** Profils d'objets utilisables par un espace raccordé : les siens et les globaux. */
  async profilesOf(tenantId: string) {
    const link = await this.prisma.networkLink.findUnique({
      where: { tenantId },
      include: { networkServer: true },
    });
    if (!link)
      throw new ConflictException('espace non raccordé au réseau LoRaWAN');
    return this.remote(() =>
      this.driverFor(link.networkServer).listDeviceProfiles(
        link.externalTenantId,
      ),
    );
  }

  /** Erreur du serveur réseau → 502, avec son message. */
  private async remote<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      throw new BadGatewayError((e as Error).message);
    }
  }
}

/** Le serveur réseau a refusé ou n'a pas répondu. */
export class BadGatewayError extends HttpException {
  constructor(message: string) {
    super(`serveur réseau : ${message}`, HttpStatus.BAD_GATEWAY);
  }
}
