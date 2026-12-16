import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  OnModuleInit,
} from '@nestjs/common';
import { setTimeout as sleep } from 'node:timers/promises';
import { DownlinkEvents } from '../ingest/downlink-events.js';
import { IngestService } from '../ingest/ingest.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { MqttClientService } from './mqtt-client.service.js';
import {
  CHIRPSTACK_DOWNLINK_TOPICS,
  CHIRPSTACK_UP_TOPIC,
  DIRECT_ACK_TOPIC,
  DIRECT_UP_TOPIC,
  routeTopic,
} from './topics.js';

/** Délais entre les tentatives quand le stockage échoue (base indisponible…). */
export const RETRY_DELAYS_MS = [500, 2000, 5000];
const SLUG_CACHE_MS = 60_000;

/**
 * Abonnement MQTT : événements ChirpStack et envois directs des locataires.
 * Les abonnements partagés ($share) permettent plusieurs instances de l'API.
 */
@Injectable()
export class MqttIngestService implements OnModuleInit {
  private readonly logger = new Logger(MqttIngestService.name);
  private readonly slugs = new Map<
    string,
    { tenantId: string | null; at: number }
  >();

  constructor(
    private readonly ingest: IngestService,
    private readonly prisma: PrismaService,
    private readonly mqtt: MqttClientService,
    private readonly downlinks: DownlinkEvents,
  ) {}

  /** Modifiable pour les tests. */
  retryDelays: number[] = RETRY_DELAYS_MS;

  onModuleInit() {
    if (!this.mqtt.enabled) {
      this.logger.log('MQTT_URL non défini : abonnement MQTT désactivé');
      return;
    }
    this.mqtt.register(
      [
        CHIRPSTACK_UP_TOPIC,
        DIRECT_UP_TOPIC,
        ...CHIRPSTACK_DOWNLINK_TOPICS,
        DIRECT_ACK_TOPIC,
      ].map((t) => `$share/sinusiot/${t}`),
      '',
      (topic, payload) => this.handle(topic, payload),
    );
    this.mqtt.connect();
  }

  async handle(topic: string, payload: Buffer): Promise<void> {
    const route = routeTopic(topic);
    if (route.kind === 'ignored') return;
    let body: unknown;
    try {
      body = JSON.parse(payload.toString('utf8'));
    } catch {
      this.logger.warn(`${topic} : JSON illisible`);
      return;
    }

    for (let attempt = 0; ; attempt++) {
      try {
        if (route.kind === 'chirpstack') {
          await this.ingest.fromChirpstack(body);
        } else if (route.kind === 'chirpstack-downlink') {
          await this.downlinks.emit({
            kind: 'chirpstack',
            event: route.event,
            body,
          });
        } else if (route.kind === 'direct-ack') {
          const tenantId = await this.tenantIdOf(route.tenantSlug);
          if (!tenantId) return;
          await this.downlinks.emit({
            kind: 'direct-ack',
            tenantId,
            deviceId: route.deviceId,
            body,
          });
        } else {
          const tenantId = await this.tenantIdOf(route.tenantSlug);
          if (!tenantId) {
            this.logger.warn(`${topic} : locataire inconnu`);
            return;
          }
          if (isLnsUplink(body)) {
            await this.ingest.fromLns(body, { tenantId });
          } else {
            const direct = { deviceId: route.deviceId, ...(body as object) };
            await this.ingest.fromDirect(direct, 'mqtt', { tenantId });
          }
        }
        return;
      } catch (error) {
        // Message refusé : le rejouer ne changerait rien.
        if (
          error instanceof BadRequestException ||
          error instanceof ForbiddenException
        ) {
          this.logger.warn(`${topic} : ${error.message}`);
          return;
        }
        const delay = this.retryDelays[attempt];
        if (delay === undefined) {
          this.logger.error(
            `${topic} : abandon après ${attempt + 1} essais : ${String(error)}`,
          );
          return;
        }
        this.logger.warn(
          `${topic} : nouvel essai dans ${delay} ms (${String(error)})`,
        );
        await sleep(delay);
      }
    }
  }

  private async tenantIdOf(slug: string): Promise<string | null> {
    const cached = this.slugs.get(slug);
    if (cached && Date.now() - cached.at < SLUG_CACHE_MS)
      return cached.tenantId;
    const tenant = await this.prisma.tenant.findUnique({
      where: { slug },
      select: { id: true },
    });
    this.slugs.set(slug, { tenantId: tenant?.id ?? null, at: Date.now() });
    return tenant?.id ?? null;
  }
}

/** Trame au format standard LoRaWAN : elle porte un DevEUI. */
function isLnsUplink(body: unknown): boolean {
  return (
    body !== null &&
    typeof body === 'object' &&
    !Array.isArray(body) &&
    'devEui' in body
  );
}
