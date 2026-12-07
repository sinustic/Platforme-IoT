import { Injectable } from '@nestjs/common';
import type { NormalizedMessage } from '@sinusiot/message-model';
import { PrismaService } from '../prisma/prisma.service.js';
import { toStoredValue, uniqueByName } from '../measurements/measurement-values.js';

export type StoreResult =
  | { stored: true; deviceId: string; measurements: number; duplicate: boolean }
  | { stored: false; reason: 'unknown_device' | 'device_disabled' };

/**
 * Enregistre un message normalisé : rattachement à l'objet, trace de
 * l'uplink, mesures, date de dernière émission. Idempotent : un message
 * déjà reçu (même id) n'ajoute rien.
 */
@Injectable()
export class MessageStoreService {
  constructor(private readonly prisma: PrismaService) {}

  async store(message: NormalizedMessage): Promise<StoreResult> {
    const { source, externalId } = message.device;
    const device = await this.prisma.device.findUnique({
      where: { source_externalId: { source, externalId } },
    });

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

    return this.prisma.$transaction(async (tx) => {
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
        return { stored: true, deviceId: device.id, measurements: 0, duplicate };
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
        await tx.device.update({ where: { id: device.id }, data: { lastSeenAt: time } });
      }
      return { stored: true, deviceId: device.id, measurements: inserted.count, duplicate };
    });
  }
}
