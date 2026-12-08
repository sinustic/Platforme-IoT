import { credentials, Metadata, type ChannelCredentials } from '@grpc/grpc-js';
import applicationGrpc from '@chirpstack/chirpstack-api/api/application_grpc_pb.js';
import applicationPb from '@chirpstack/chirpstack-api/api/application_pb.js';
import deviceProfileGrpc from '@chirpstack/chirpstack-api/api/device_profile_grpc_pb.js';
import deviceProfilePb from '@chirpstack/chirpstack-api/api/device_profile_pb.js';
import gatewayGrpc from '@chirpstack/chirpstack-api/api/gateway_grpc_pb.js';
import gatewayPb from '@chirpstack/chirpstack-api/api/gateway_pb.js';
import tenantGrpc from '@chirpstack/chirpstack-api/api/tenant_grpc_pb.js';
import tenantPb from '@chirpstack/chirpstack-api/api/tenant_pb.js';
import commonPb from '@chirpstack/chirpstack-api/common/common_pb.js';
import timestampPb from 'google-protobuf/google/protobuf/timestamp_pb.js';

const PAGE = 100;
const DEADLINE_MS = 10_000;

/** Libellés des énumérations ChirpStack (région, version LoRaWAN). */
const REGION = Object.fromEntries(
  Object.entries(commonPb.Region).map(([k, v]) => [v, k]),
) as Record<number, string>;
const MAC_VERSION = Object.fromEntries(
  Object.entries(commonPb.MacVersion).map(([k, v]) => [
    v,
    k.replace(/^LORAWAN_/, '').replace(/_/g, '.'),
  ]),
) as Record<number, string>;

export interface CsGateway {
  id: string;
  name: string;
  description: string | null;
  latitude: number | null;
  longitude: number | null;
  lastSeenAt: Date | null;
}

export interface CsTrafficPoint {
  time: Date;
  rx: number;
  tx: number;
}

export interface CsDeviceProfile {
  id: string;
  name: string;
  region: string;
  macVersion: string;
  supportsOtaa: boolean;
  supportsClassB: boolean;
  supportsClassC: boolean;
  /** null : profil global, utilisable par tous les locataires ChirpStack. */
  tenantId: string | null;
}

/** Erreur renvoyée par ChirpStack, avec un message lisible. */
export class ChirpstackError extends Error {
  constructor(
    readonly code: number | undefined,
    message: string,
  ) {
    super(message);
  }
}

type Callback<Res> = (err: Error | null, res?: Res) => void;
type Invoke<Res> = (
  meta: Metadata,
  opts: { deadline: Date },
  cb: Callback<Res>,
) => unknown;

/**
 * Client de l'API gRPC de ChirpStack v4. `url` : `hôte:port`, préfixé de
 * `https://` pour TLS ; `token` : clé d'API administrateur.
 */
export class ChirpstackClient {
  private readonly meta = new Metadata();
  private readonly tenants: InstanceType<typeof tenantGrpc.TenantServiceClient>;
  private readonly applications: InstanceType<
    typeof applicationGrpc.ApplicationServiceClient
  >;
  private readonly profiles: InstanceType<
    typeof deviceProfileGrpc.DeviceProfileServiceClient
  >;
  private readonly gateways: InstanceType<
    typeof gatewayGrpc.GatewayServiceClient
  >;

  constructor(url: string, token: string) {
    const secure = url.startsWith('https://');
    const target = url.replace(/^https?:\/\//, '').replace(/\/+$/, '');
    const creds: ChannelCredentials = secure
      ? credentials.createSsl()
      : credentials.createInsecure();
    this.tenants = new tenantGrpc.TenantServiceClient(target, creds);
    this.applications = new applicationGrpc.ApplicationServiceClient(
      target,
      creds,
    );
    this.profiles = new deviceProfileGrpc.DeviceProfileServiceClient(
      target,
      creds,
    );
    this.gateways = new gatewayGrpc.GatewayServiceClient(target, creds);
    this.meta.set('authorization', `Bearer ${token}`);
  }

  close() {
    for (const c of [
      this.tenants,
      this.applications,
      this.profiles,
      this.gateways,
    ])
      c.close();
  }

  private call<Res>(invoke: Invoke<Res>): Promise<Res> {
    return new Promise((resolve, reject) => {
      invoke(
        this.meta,
        { deadline: new Date(Date.now() + DEADLINE_MS) },
        (err, res) => {
          if (err) {
            const e = err as Error & { code?: number; details?: string };
            reject(new ChirpstackError(e.code, e.details || e.message));
          } else if (!res)
            reject(new ChirpstackError(undefined, 'réponse vide'));
          else resolve(res);
        },
      );
    });
  }

  // --- Locataires ---

  async countTenants(): Promise<number> {
    const req = new tenantPb.ListTenantsRequest();
    req.setLimit(1);
    const res = await this.call<tenantPb.ListTenantsResponse>((m, o, cb) =>
      this.tenants.list(req, m, o, cb),
    );
    return res.getTotalCount();
  }

  /**
   * Locataire ChirpStack d'un espace SinusIoT. Il ne gère pas de passerelles :
   * celles du réseau, communes, reçoivent les trames de tous les locataires.
   */
  async createTenant(name: string, description: string): Promise<string> {
    const t = new tenantPb.Tenant();
    t.setName(name);
    t.setDescription(description);
    t.setCanHaveGateways(false);
    t.setPrivateGatewaysUp(false);
    t.setPrivateGatewaysDown(false);
    const req = new tenantPb.CreateTenantRequest();
    req.setTenant(t);
    const res = await this.call<tenantPb.CreateTenantResponse>((m, o, cb) =>
      this.tenants.create(req, m, o, cb),
    );
    return res.getId();
  }

  async tenantExists(id: string): Promise<boolean> {
    const req = new tenantPb.GetTenantRequest();
    req.setId(id);
    try {
      await this.call<tenantPb.GetTenantResponse>((m, o, cb) =>
        this.tenants.get(req, m, o, cb),
      );
      return true;
    } catch (e) {
      if (e instanceof ChirpstackError && e.code === 5) return false;
      throw e;
    }
  }

  // --- Applications ---

  async createApplication(
    tenantId: string,
    name: string,
    description: string,
  ): Promise<string> {
    const a = new applicationPb.Application();
    a.setTenantId(tenantId);
    a.setName(name);
    a.setDescription(description);
    const req = new applicationPb.CreateApplicationRequest();
    req.setApplication(a);
    const res = await this.call<applicationPb.CreateApplicationResponse>(
      (m, o, cb) => this.applications.create(req, m, o, cb),
    );
    return res.getId();
  }

  async applicationExists(id: string): Promise<boolean> {
    const req = new applicationPb.GetApplicationRequest();
    req.setId(id);
    try {
      await this.call<applicationPb.GetApplicationResponse>((m, o, cb) =>
        this.applications.get(req, m, o, cb),
      );
      return true;
    } catch (e) {
      if (e instanceof ChirpstackError && e.code === 5) return false;
      throw e;
    }
  }

  // --- Profils d'objets ---

  /** Profils utilisables par un locataire : les siens et les profils globaux. */
  async listDeviceProfiles(tenantId?: string): Promise<CsDeviceProfile[]> {
    const out: CsDeviceProfile[] = [];
    const seen = new Set<string>();
    const scopes: { tenantId?: string; globalOnly?: boolean }[] = tenantId
      ? [{ tenantId }, { globalOnly: true }]
      : [{ globalOnly: true }];
    for (const scope of scopes) {
      for (let offset = 0; ; offset += PAGE) {
        const req = new deviceProfilePb.ListDeviceProfilesRequest();
        req.setLimit(PAGE);
        req.setOffset(offset);
        if (scope.tenantId) {
          req.setTenantId(scope.tenantId);
          req.setTenantOnly(true);
        }
        if (scope.globalOnly) req.setGlobalOnly(true);
        const res = await this.call<deviceProfilePb.ListDeviceProfilesResponse>(
          (m, o, cb) => this.profiles.list(req, m, o, cb),
        );
        for (const p of res.getResultList()) {
          if (seen.has(p.getId())) continue;
          seen.add(p.getId());
          out.push({
            id: p.getId(),
            name: p.getName(),
            region: REGION[p.getRegion()] ?? String(p.getRegion()),
            macVersion:
              MAC_VERSION[p.getMacVersion()] ?? String(p.getMacVersion()),
            supportsOtaa: p.getSupportsOtaa(),
            supportsClassB: p.getSupportsClassB(),
            supportsClassC: p.getSupportsClassC(),
            tenantId: scope.globalOnly ? null : (scope.tenantId ?? null),
          });
        }
        if (offset + PAGE >= res.getTotalCount()) break;
      }
    }
    return out;
  }

  // --- Passerelles ---

  async listGateways(): Promise<CsGateway[]> {
    const out: CsGateway[] = [];
    for (let offset = 0; ; offset += PAGE) {
      const req = new gatewayPb.ListGatewaysRequest();
      req.setLimit(PAGE);
      req.setOffset(offset);
      const res = await this.call<gatewayPb.ListGatewaysResponse>((m, o, cb) =>
        this.gateways.list(req, m, o, cb),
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

  async gatewayTraffic(
    gatewayId: string,
    from: Date,
    to: Date,
    bucket: 'hour' | 'day',
  ): Promise<CsTrafficPoint[]> {
    const req = new gatewayPb.GetGatewayMetricsRequest();
    req.setGatewayId(gatewayId);
    req.setStart(timestampPb.Timestamp.fromDate(from));
    req.setEnd(timestampPb.Timestamp.fromDate(to));
    req.setAggregation(
      bucket === 'hour' ? commonPb.Aggregation.HOUR : commonPb.Aggregation.DAY,
    );
    const res = await this.call<gatewayPb.GetGatewayMetricsResponse>(
      (m, o, cb) => this.gateways.getMetrics(req, m, o, cb),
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
