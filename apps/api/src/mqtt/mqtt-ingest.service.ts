import { BadRequestException, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import mqtt, { type MqttClient } from 'mqtt';
import { IngestService } from '../ingest/ingest.service.js';
import { CHIRPSTACK_UP_TOPIC, DIRECT_UP_TOPIC, routeTopic } from './topics.js';

/**
 * Abonnement MQTT : événements ChirpStack et envois directs.
 * Actif seulement si MQTT_URL est défini (ex. mqtt://localhost:1883).
 * Les abonnements partagés ($share) permettent plusieurs instances de l'API.
 */
@Injectable()
export class MqttIngestService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MqttIngestService.name);
  private client?: MqttClient;

  constructor(private readonly ingest: IngestService) {}

  onModuleInit() {
    const url = process.env.MQTT_URL;
    if (!url) {
      this.logger.log('MQTT_URL non défini : abonnement MQTT désactivé');
      return;
    }
    this.client = mqtt.connect(url, {
      clientId: `sinusiot-api-${process.pid}`,
      username: process.env.MQTT_USERNAME,
      password: process.env.MQTT_PASSWORD,
      reconnectPeriod: 5000,
    });
    this.client.on('connect', () => {
      this.logger.log(`connecté à ${url}`);
      this.client?.subscribe(
        [`$share/sinusiot/${CHIRPSTACK_UP_TOPIC}`, `$share/sinusiot/${DIRECT_UP_TOPIC}`],
        { qos: 1 },
      );
    });
    this.client.on('error', (err) => this.logger.error(`MQTT : ${err.message}`));
    this.client.on('message', (topic, payload) => {
      void this.handle(topic, payload);
    });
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
    try {
      if (route.kind === 'chirpstack') {
        await this.ingest.fromChirpstack(body);
      } else {
        const direct = { deviceId: route.deviceId, ...(body as object) };
        await this.ingest.fromDirect(direct, 'mqtt');
      }
    } catch (error) {
      const reason = error instanceof BadRequestException ? error.message : String(error);
      this.logger.warn(`${topic} : ${reason}`);
    }
  }

  async onModuleDestroy() {
    await this.client?.endAsync();
  }
}
