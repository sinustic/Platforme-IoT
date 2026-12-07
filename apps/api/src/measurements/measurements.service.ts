import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { fromStoredValue, type StoredValue } from './measurement-values.js';
import { MeasurementsQuery } from './measurements.query.js';

const DEFAULT_LIMIT = 500;

@Injectable()
export class MeasurementsService {
  constructor(private readonly prisma: PrismaService) {}

  private async assertDevice(deviceId: string) {
    const device = await this.prisma.device.findUnique({ where: { id: deviceId } });
    if (!device) throw new NotFoundException('objet introuvable');
  }

  /** Mesures d'un objet, les plus récentes d'abord. */
  async list(deviceId: string, query: MeasurementsQuery) {
    await this.assertDevice(deviceId);
    const rows = await this.prisma.measurement.findMany({
      where: {
        deviceId,
        name: query.name,
        time: {
          gte: query.from ? new Date(query.from) : undefined,
          lte: query.to ? new Date(query.to) : undefined,
        },
      },
      orderBy: { time: 'desc' },
      take: query.limit ?? DEFAULT_LIMIT,
    });
    return rows.map((r) => ({ time: r.time, name: r.name, value: fromStoredValue(r) }));
  }

  /** Dernière valeur de chaque grandeur de l'objet. */
  async latest(deviceId: string) {
    await this.assertDevice(deviceId);
    const rows = await this.prisma.$queryRaw<
      Array<StoredValue & { time: Date; name: string }>
    >`
      SELECT DISTINCT ON (name)
        name, time, value_num AS "valueNum", value_text AS "valueText", value_bool AS "valueBool"
      FROM measurements
      WHERE device_id = ${deviceId}::uuid
      ORDER BY name, time DESC
    `;
    return rows.map((r) => ({ time: r.time, name: r.name, value: fromStoredValue(r) }));
  }
}
