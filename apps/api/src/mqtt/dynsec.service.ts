import {
  Injectable,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { MqttClientService } from './mqtt-client.service.js';

const CONTROL_TOPIC = '$CONTROL/dynamic-security/v1';
const RESPONSE_TOPIC = `${CONTROL_TOPIC}/response`;
const TIMEOUT_MS = 5000;

export interface DynsecCommand {
  command: string;
  [key: string]: unknown;
}

interface DynsecResponse {
  command: string;
  error?: string;
  correlationData?: string;
}

export class DynsecError extends Error {
  constructor(
    readonly command: string,
    readonly reason: string,
  ) {
    super(`${command} : ${reason}`);
  }
}

/**
 * Pilote le plugin Dynamic Security de Mosquitto (comptes et rôles du broker)
 * par son API MQTT `$CONTROL/dynamic-security/v1`.
 */
@Injectable()
export class DynsecService implements OnModuleInit {
  private readonly pending = new Map<string, (r: DynsecResponse) => void>();

  constructor(private readonly mqtt: MqttClientService) {}

  onModuleInit() {
    this.mqtt.register([RESPONSE_TOPIC], '$CONTROL/', (_topic, payload) =>
      this.onResponse(payload),
    );
  }

  /** Exécute une commande ; lève DynsecError si le broker la refuse. */
  async run(command: DynsecCommand): Promise<void> {
    if (!this.mqtt.enabled)
      throw new ServiceUnavailableException('MQTT non configuré');
    this.mqtt.connect();
    const correlationData = randomUUID();
    const response = new Promise<DynsecResponse>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(correlationData);
        reject(new ServiceUnavailableException('le broker MQTT ne répond pas'));
      }, TIMEOUT_MS);
      this.pending.set(correlationData, (r) => {
        clearTimeout(timer);
        resolve(r);
      });
    });
    await this.mqtt.publish(
      CONTROL_TOPIC,
      JSON.stringify({ commands: [{ ...command, correlationData }] }),
    );
    const r = await response;
    if (r.error) throw new DynsecError(command.command, r.error);
  }

  /** Comme run, mais une erreur « existe déjà » n'en est pas une. */
  async ensure(command: DynsecCommand): Promise<void> {
    try {
      await this.run(command);
    } catch (error) {
      if (!(
        error instanceof DynsecError && /already exists/i.test(error.reason)
      ))
        throw error;
    }
  }

  onResponse(payload: Buffer): void {
    let body: { responses?: DynsecResponse[] };
    try {
      body = JSON.parse(payload.toString('utf8'));
    } catch {
      return;
    }
    for (const r of body.responses ?? []) {
      const resolve = r.correlationData && this.pending.get(r.correlationData);
      if (resolve) {
        this.pending.delete(r.correlationData!);
        resolve(r);
      }
    }
  }
}
