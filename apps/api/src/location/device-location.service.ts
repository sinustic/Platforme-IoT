import { Injectable } from '@nestjs/common';
import type { Device } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { distanceM, estimateLocation, type HeardBy } from './estimate.js';

export const LOCATION_PERIODS = { '24h': 86_400_000, '7d': 7 * 86_400_000 };
export type LocationPeriod = keyof typeof LOCATION_PERIODS;

/** Position approchée des objets LoRaWAN d'après les passerelles qui les entendent. */
@Injectable()
export class DeviceLocationService {
  constructor(private readonly prisma: PrismaService) {}

  async estimate(device: Device, period: LocationPeriod, now = new Date()) {
    const from = new Date(now.getTime() - LOCATION_PERIODS[period]);
    // Passerelles qui ont reçu l'objet sur la période, avec leur position connue.
    const rows = await this.prisma.$queryRaw<
      Array<{
        id: string;
        name: string | null;
        latitude: number | null;
        longitude: number | null;
        rssi: number | null;
        snr: number | null;
        frames: number;
      }>
    >`
      SELECT lower(g->>'gatewayId') AS id, gw.name, gw.latitude, gw.longitude,
        avg((g->>'rssi')::float8) AS rssi,
        avg((g->>'snr')::float8) AS snr,
        count(*)::int AS frames
      FROM uplinks u
      CROSS JOIN LATERAL jsonb_array_elements(u.transport->'gateways') g
      LEFT JOIN gateways gw ON gw.id = lower(g->>'gatewayId')
      WHERE u.device_id = ${device.id}::uuid AND u.protocol = 'lorawan'
        AND u.time >= ${from}
      GROUP BY 1, 2, 3, 4
      ORDER BY rssi DESC NULLS LAST
    `;
    const gateways = rows.map((r) => ({
      id: r.id,
      name: r.name,
      latitude: r.latitude,
      longitude: r.longitude,
      rssi: r.rssi === null ? null : Math.round(r.rssi * 10) / 10,
      snr: r.snr === null ? null : Math.round(r.snr * 10) / 10,
      frames: r.frames,
      located: r.latitude !== null && r.longitude !== null && r.rssi !== null,
    }));
    const heard: HeardBy[] = gateways
      .filter((g) => g.located)
      .map((g) => ({
        gatewayId: g.id,
        latitude: g.latitude!,
        longitude: g.longitude!,
        rssi: g.rssi!,
        frames: g.frames,
      }));
    const estimate = estimateLocation(heard);
    const declared =
      device.latitude !== null && device.longitude !== null
        ? { latitude: device.latitude, longitude: device.longitude }
        : null;
    return {
      period,
      estimate,
      declared,
      /** Écart entre la position déclarée et l'estimation, en mètres. */
      distanceFromDeclaredM:
        estimate && declared ? Math.round(distanceM(estimate, declared)) : null,
      gateways,
    };
  }
}
