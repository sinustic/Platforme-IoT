import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import mqtt, { type IPublishPacket, type MqttClient } from 'mqtt';

export type MessageHandler = (
  topic: string,
  payload: Buffer,
) => Promise<void> | void;

/**
 * Connexion unique au broker, partagée par l'ingestion et l'administration des comptes.
 * Active seulement si MQTT_URL est défini (ex. mqtt://localhost:1883).
 *
 * Les messages QoS 1 ne sont acquittés qu'après leur traitement : si l'API
 * s'arrête avant d'avoir stocké un message, le broker le redistribue.
 * Le traitement est séquentiel par connexion, ce qui freine naturellement
 * le broker quand la base ralentit ; on monte en charge en lançant
 * plusieurs instances (abonnements partagés).
 */
@Injectable()
export class MqttClientService implements OnModuleDestroy {
  private readonly logger = new Logger(MqttClientService.name);
  private client?: MqttClient;
  private readonly subscriptions: string[] = [];
  private readonly handlers: { prefix: string; handle: MessageHandler }[] = [];

  get enabled(): boolean {
    return Boolean(process.env.MQTT_URL);
  }

  /** Enregistre un abonnement et le gestionnaire des topics commençant par `prefix`. */
  register(topics: string[], prefix: string, handle: MessageHandler): void {
    this.subscriptions.push(...topics);
    this.handlers.push({ prefix, handle });
    if (this.client?.connected)
      void this.client.subscribeAsync(topics, { qos: 1 });
  }

  /** Ouvre la connexion (une seule fois). Sans MQTT_URL, ne fait rien. */
  connect(): MqttClient | undefined {
    if (this.client || !this.enabled) return this.client;
    const url = process.env.MQTT_URL!;
    const client = mqtt.connect(url, {
      clientId: `sinusiot-api-${process.pid}-${Math.random().toString(16).slice(2, 8)}`,
      username: process.env.MQTT_USERNAME || undefined,
      password: process.env.MQTT_PASSWORD || undefined,
      reconnectPeriod: 5000,
    });
    client.handleMessage = (packet, done) => {
      void this.dispatch(packet).finally(() => done());
    };
    client.on('connect', () => {
      this.logger.log(`connecté à ${url}`);
      if (this.subscriptions.length) {
        client.subscribe(this.subscriptions, { qos: 1 }, (err, granted) => {
          if (err) return this.logger.error(`abonnement : ${err.message}`);
          for (const g of granted ?? []) {
            if (g.qos === 128)
              this.logger.error(`abonnement refusé par le broker : ${g.topic}`);
          }
        });
      }
    });
    client.on('error', (err) => this.logger.error(`MQTT : ${err.message}`));
    this.client = client;
    return client;
  }

  async publish(topic: string, payload: string): Promise<void> {
    const client = this.connect();
    if (!client) throw new Error('MQTT non configuré');
    await client.publishAsync(topic, payload, { qos: 1 });
  }

  private async dispatch(packet: IPublishPacket): Promise<void> {
    const payload = Buffer.isBuffer(packet.payload)
      ? packet.payload
      : Buffer.from(packet.payload);
    // Le préfixe le plus long l'emporte.
    const handler = this.handlers
      .filter((h) => packet.topic.startsWith(h.prefix))
      .sort((a, b) => b.prefix.length - a.prefix.length)[0];
    try {
      await handler?.handle(packet.topic, payload);
    } catch (error) {
      this.logger.error(`${packet.topic} : ${String(error)}`);
    }
  }

  async onModuleDestroy() {
    await this.client?.endAsync();
  }
}
