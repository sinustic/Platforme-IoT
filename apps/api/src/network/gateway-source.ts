import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { credentials, Metadata } from '@grpc/grpc-js';
import gatewayGrpc from '@chirpstack/chirpstack-api/api/gateway_grpc_pb.js';
import gatewayPb from '@chirpstack/chirpstack-api/api/gateway_pb.js';
import commonPb from '@chirpstack/chirpstack-api/common/common_pb.js';
import timestampPb from 'google-protobuf/google/protobuf/timestamp_pb.js';

/** Passerelle telle que le serveur réseau la connaît. */
export interface SourceGateway {
  id: string;
  name: string;
  description: string | null;
  latitude: number | null;
  longitude: number | null;
  lastSeenAt: Date | null;
}

export interface TrafficPoint {
  time: Date;
  rx: number;
  tx: number;
}

/**
 * Source des passerelles du réseau. L'implémentation par défaut interroge
 * l'API gRPC de ChirpStack ; les tests en injectent une autre.
 */
export abstract class GatewaySource {
  /** false : pas de serveur réseau configuré, la supervision est en pause. */
  abstract readonly enabled: boolean;
  abstract list(): Promise<SourceGateway[]>;
  /** Trames reçues et émises par heure (ou par jour au-delà de 2 jours). */
  abstract traffic(
    gatewayId: string,
    from: Date,
    to: Date,
    bucket: 'hour' | 'day',
  ): Promise<TrafficPoint[]>;
}

const PAGE = 100;

/**
 * API gRPC de ChirpStack v4 (CHIRPSTACK_API_URL, ex. `localhost:8080`, et
 * CHIRPSTACK_API_TOKEN, une clé d'API administrateur créée dans ChirpStack).
 */
@Injectable()
export class ChirpstackGatewaySource
  extends GatewaySource
  implements OnModuleDestroy
{
  private readonly logger = new Logger('ChirpStack');
  private readonly client?: InstanceType<
    typeof gatewayGrpc.GatewayServiceClient
  >;
  private readonly meta = new Metadata();
  readonly enabled: boolean;

  constructor() {
    super();
    const url = process.env.CHIRPSTACK_API_URL;
    const token = process.env.CHIRPSTACK_API_TOKEN;
    this.enabled = Boolean(url && token);
    if (!url || !token) {
      this.logger.warn(
        'CHIRPSTACK_API_URL ou CHIRPSTACK_API_TOKEN absent : supervision des passerelles en pause',
      );
      return;
    }
    const secure = url.startsWith('https://');
    const target = url.replace(/^https?:\/\//, '');
    this.client = new gatewayGrpc.GatewayServiceClient(
      target,
      secure ? credentials.createSsl() : credentials.createInsecure(),
    );
    this.meta.set('authorization', `Bearer ${token}`);
  }

  onModuleDestroy() {
    this.client?.close();
  }

  /** Appel unaire avec jeton et délai de 10 s. */
  private call<Res>(
    invoke: (
      meta: Metadata,
      opts: { deadline: Date },
      cb: (err: Error | null, res?: Res) => void,
    ) => unknown,
  ): Promise<Res> {
    return new Promise((resolve, reject) => {
      invoke(
        this.meta,
        { deadline: new Date(Date.now() + 10_000) },
        (err, res) =>
          err || !res ? reject(err ?? new Error('réponse vide')) : resolve(res),
      );
    });
  }

  async list(): Promise<SourceGateway[]> {
    if (!this.client) return [];
    const out: SourceGateway[] = [];
    for (let offset = 0; ; offset += PAGE) {
      const req = new gatewayPb.ListGatewaysRequest();
      req.setLimit(PAGE);
      req.setOffset(offset);
      const client = this.client;
      const res = await this.call<gatewayPb.ListGatewaysResponse>((m, o, cb) =>
        client.list(req, m, o, cb),
      );
      for (const g of res.getResultList()) {
        const loc = g.getLocation();
        const hasLoc =
          loc && (loc.getLatitude() !== 0 || loc.getLongitude() !== 0);
        out.push({
          id: g.getGatewayId().toLowerCase(),
          name: g.getName() || g.getGatewayId(),
          description: g.getDescription() || null,
          latitude: hasLoc ? loc.getLatitude() : null,
          longitude: hasLoc ? loc.getLongitude() : null,
          lastSeenAt: g.getLastSeenAt()?.toDate() ?? null,
        });
      }
      if (offset + PAGE >= res.getTotalCount()) return out;
    }
  }

  async traffic(
    gatewayId: string,
    from: Date,
    to: Date,
    bucket: 'hour' | 'day',
  ): Promise<TrafficPoint[]> {
    if (!this.client) return [];
    const req = new gatewayPb.GetGatewayMetricsRequest();
    req.setGatewayId(gatewayId);
    req.setStart(timestampPb.Timestamp.fromDate(from));
    req.setEnd(timestampPb.Timestamp.fromDate(to));
    req.setAggregation(
      bucket === 'hour' ? commonPb.Aggregation.HOUR : commonPb.Aggregation.DAY,
    );
    const client = this.client;
    const res = await this.call<gatewayPb.GetGatewayMetricsResponse>(
      (m, o, cb) => client.getMetrics(req, m, o, cb),
    );
    const rx = res.getRxPackets();
    const tx = res.getTxPackets();
    const times = rx?.getTimestampsList() ?? [];
    const rxData = rx?.getDatasetsList()[0]?.getDataList() ?? [];
    const txData = tx?.getDatasetsList()[0]?.getDataList() ?? [];
    return times.map((t, i) => ({
      time: t.toDate(),
      rx: rxData[i] ?? 0,
      tx: txData[i] ?? 0,
    }));
  }
}
