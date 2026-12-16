import { Injectable, Logger } from '@nestjs/common';
import type { NormalizedMessage } from '@sinusiot/message-model';
import { AlertsService } from '../alerts/alerts.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { WebhooksService } from '../webhooks/webhooks.service.js';
import {
  ingestDelay,
  ingestDuration,
  ingestMeasurements,
  ingestMessages,
  secondsSince,
} from '../metrics/metrics.js';
import {
  toStoredValue,
  uniqueByName,
} from '../measurements/measurement-values.js';

export type StoreResult =
  | { stored: true; deviceId: string; measurements: number; duplicate: boolean }
  | {
      stored: false;
      reason: 'unknown_device' | 'device_disabled' | 'forbidden';
    };

export interface StoreOptions {
  /** Si défini, l'objet doit appartenir à ce locataire (envoi par clé API). */
  tenantId?: string;
}

/**
 * Enregistre un message normalisé : rattachement à l'objet, trace de
 * l'uplink, mesures, date de dernière émission. Idempotent : un message
 * déjà reçu (même id) n'ajoute rien.
 */
@Injectable()
export class MessageStoreService {
  private readonly logger = new Logger(MessageStoreService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly alerts: AlertsService,
    private readonly webhooks: WebhooksService,
  ) {}

  async store(
    message: NormalizedMessage,
    options: StoreOptions = {},
  ): Promise<StoreResult> {
    const start = process.hrtime.bigint();
    const protocol = message.transport.protocol;
    try {
      const result = await this.storeOnce(message, options);
      ingestMessages.inc({
        protocol,
        outcome: !result.stored
          ? result.reason
          : result.duplicate
            ? 'duplicate'
            : 'stored',
      });
      if (result.stored && !result.duplicate) {
        ingestMeasurements.inc(result.measurements);
        const delay = (Date.now() - Date.parse(message.observedAt)) / 1000;
        if (Number.isFinite(delay) && delay >= 0) ingestDelay.observe(delay);
      }
      return result;
    } catch (e) {
      ingestMessages.inc({ protocol, outcome: 'error' });
      throw e;
    } finally {
      ingestDuration.observe(secondsSince(start));
    }
  }

  private async storeOnce(
    message: NormalizedMessage,
    options: StoreOptions,
  ): Promise<StoreResult> {
    const { source, externalId } = message.device;
    const device = await this.prisma.device.findUnique({
      where: { source_externalId: { source, externalId } },
    });

    if (options.tenantId && device?.tenantId !== options.tenantId) {
      // On ne révèle pas si l'objet existe chez un autre locataire.
      return { stored: false, reason: 'forbidden' };
    }
    if (!device) {
      await this.prisma.unknownDevice.upsert({
        where: { source_externalId: { source, externalId } },
        create: { source, externalId },
        update: { attempts: { increment: 1 }, lastSeenAt: new Date() },
      });
      return { stored: false, reason: 'unknown_device' };
    }
    if (!device.enabled) return { stored: false, reason: 'device_disabled' };

    const time = new Date(message.observedAt);
    const measurements = uniqueByName(message.measurements);

    const result: StoreResult = await this.prisma.$transaction(async (tx) => {
      const uplink = await tx.uplink.createMany({
        data: [
          {
            time,
            messageId: message.id,
            deviceId: device.id,
            receivedAt: new Date(message.receivedAt),
            protocol: message.transport.protocol,
            transport: message.transport as object,
            rawPayload: message.rawPayload ?? null,
          },
        ],
        skipDuplicates: true,
      });
      const duplicate = uplink.count === 0;
      if (duplicate) {
        return {
          stored: true,
          deviceId: device.id,
          measurements: 0,
          duplicate,
        };
      }

      const inserted = await tx.measurement.createMany({
        data: measurements.map((m) => ({
          time,
          deviceId: device.id,
          name: m.name,
          ...toStoredValue(m.value),
        })),
        skipDuplicates: true,
      });
      if (!device.lastSeenAt || device.lastSeenAt < time) {
        await tx.device.update({
          where: { id: device.id },
          data: { lastSeenAt: time },
        });
      }
      return {
        stored: true,
        deviceId: device.id,
        measurements: inserted.count,
        duplicate,
      };
    });

    if (result.stored && !result.duplicate) {
      // Une erreur d'alerte ne doit jamais faire perdre la mesure déjà stockée.
      await this.alerts
        .evaluateMessage(device, measurements, new Date(message.observedAt))
        .catch((e) => this.logger.error(`alertes : ${String(e)}`));
      await this.webhooks
        .onMeasurement(device, { ...message, measurements })
        .catch((e) => this.logger.error(`webhooks : ${String(e)}`));
    }
    return result;
  }
}
