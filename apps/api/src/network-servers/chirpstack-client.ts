import { credentials, Metadata, type ChannelCredentials } from '@grpc/grpc-js';
import applicationGrpc from '@chirpstack/chirpstack-api/api/application_grpc_pb.js';
import applicationPb from '@chirpstack/chirpstack-api/api/application_pb.js';
import deviceGrpc from '@chirpstack/chirpstack-api/api/device_grpc_pb.js';
import devicePb from '@chirpstack/chirpstack-api/api/device_pb.js';
import deviceProfileGrpc from '@chirpstack/chirpstack-api/api/device_profile_grpc_pb.js';
import deviceProfilePb from '@chirpstack/chirpstack-api/api/device_profile_pb.js';
import fuotaGrpc from '@chirpstack/chirpstack-api/api/fuota_grpc_pb.js';
import fuotaPb from '@chirpstack/chirpstack-api/api/fuota_pb.js';
import multicastPb from '@chirpstack/chirpstack-api/api/multicast_group_pb.js';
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

/** Passerelle à créer ou modifier dans ChirpStack. */
export interface CsGatewayInput {
  id: string;
  name: string;
  description?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  altitude?: number | null;
  /** Locataire ChirpStack de la passerelle (création seulement). */
  tenantId?: string;
}

/** Campagne de mise à jour par radio (FUOTA) à créer dans ChirpStack. */
export interface CsFuotaInput {
  name: string;
  applicationId: string;
  deviceProfileId: string;
  payload: Buffer;
  multicastClass: 'C' | 'B';
  multicastFrequency: number;
  multicastDr: number;
  redundancyPercent: number;
  devEuis: string[];
}

export interface CsFuotaState {
  createdAt: Date | null;
  startedAt: Date | null;
  completedAt: Date | null;
  devices: Array<{
    devEui: string;
    mcGroupSetupAt: Date | null;
    fragSessionSetupAt: Date | null;
    mcSessionAt: Date | null;
    fragStatusAt: Date | null;
    completedAt: Date | null;
    error: string | null;
  }>;
  jobs: Array<{
    job: string;
    createdAt: Date | null;
    completedAt: Date | null;
    attempts: number;
    maxRetries: number;
    warning: string | null;
    error: string | null;
  }>;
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

/** Objet LoRaWAN tel que ChirpStack le connaît. */
export interface CsDevice {
  devEui: string;
  name: string;
  description: string;
  applicationId: string;
  deviceProfileId: string;
  deviceProfileName?: string;
  joinEui: string | null;
  disabled: boolean;
  lastSeenAt: Date | null;
}

export interface CsDeviceInput {
  devEui: string;
  name: string;
  description?: string;
  applicationId: string;
  deviceProfileId: string;
  joinEui?: string | null;
  disabled?: boolean;
}

/** Ordre à mettre dans la file d'un objet. */
export interface CsDownlinkInput {
  devEui: string;
  fPort: number;
  data: Buffer;
  confirmed: boolean;
  expiresAt: Date;
}

export interface CsActivation {
  devAddr: string;
  fCntUp: number;
}

/** Codes gRPC utiles. */
export const GRPC_NOT_FOUND = 5;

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
  private readonly devices: InstanceType<typeof deviceGrpc.DeviceServiceClient>;
  private readonly fuota: InstanceType<typeof fuotaGrpc.FuotaServiceClient>;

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
    this.devices = new deviceGrpc.DeviceServiceClient(target, creds);
    this.fuota = new fuotaGrpc.FuotaServiceClient(target, creds);
    this.meta.set('authorization', `Bearer ${token}`);
  }

  close() {
    for (const c of [
      this.tenants,
      this.applications,
      this.profiles,
      this.gateways,
      this.devices,
      this.fuota,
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

  /** Région et prise en charge de la mise à jour par radio (TS004 et TS005). */
  async deviceProfileFuota(
    id: string,
  ): Promise<{ region: string; supportsFuota: boolean } | null> {
    const req = new deviceProfilePb.GetDeviceProfileRequest();
    req.setId(id);
    try {
      const res = await this.call<deviceProfilePb.GetDeviceProfileResponse>(
        (m, o, cb) => this.profiles.get(req, m, o, cb),
      );
      const p = res.getDeviceProfile()!;
      const app = p.getAppLayerParams();
      return {
        region: REGION[p.getRegion()] ?? String(p.getRegion()),
        supportsFuota:
          !!app && app.getTs004Version() > 0 && app.getTs005Version() > 0,
      };
    } catch (e) {
      if (e instanceof ChirpstackError && e.code === GRPC_NOT_FOUND)
        return null;
      throw e;
    }
  }

  // --- Mises à jour par radio (FUOTA, ChirpStack 4.12 et plus) ---

  /** Crée la campagne et y ajoute les objets ; renvoie son identifiant. */
  async createFuota(f: CsFuotaInput): Promise<string> {
    const d = new fuotaPb.FuotaDeployment();
    d.setName(f.name);
    d.setApplicationId(f.applicationId);
    d.setDeviceProfileId(f.deviceProfileId);
    d.setMulticastGroupType(
      f.multicastClass === 'B'
        ? multicastPb.MulticastGroupType.CLASS_B
        : multicastPb.MulticastGroupType.CLASS_C,
    );
    d.setMulticastClassCSchedulingType(
      multicastPb.MulticastGroupSchedulingType.DELAY,
    );
    d.setMulticastDr(f.multicastDr);
    d.setMulticastFrequency(f.multicastFrequency);
    d.setMulticastClassBPingSlotPeriodicity(1);
    d.setCalculateMulticastTimeout(true);
    d.setUnicastMaxRetryCount(3);
    d.setCalculateFragmentationFragmentSize(true);
    d.setFragmentationRedundancyPercentage(f.redundancyPercent);
    d.setFragmentationSessionIndex(0);
    d.setFragmentationMatrix(0);
    d.setFragmentationBlockAckDelay(1);
    d.setFragmentationDescriptor(new Uint8Array(4));
    d.setRequestFragmentationSessionStatus(
      fuotaPb.RequestFragmentationSessionStatus.AFTER_SESSION_TIMEOUT,
    );
    d.setPayload(new Uint8Array(f.payload));
    const req = new fuotaPb.CreateFuotaDeploymentRequest();
    req.setDeployment(d);
    const res = await this.call<fuotaPb.CreateFuotaDeploymentResponse>(
      (m, o, cb) => this.fuota.createDeployment(req, m, o, cb),
    );
    const id = res.getId();
    const add = new fuotaPb.AddDevicesToFuotaDeploymentRequest();
    add.setFuotaDeploymentId(id);
    add.setDevEuisList(f.devEuis);
    await this.call((m, o, cb) => this.fuota.addDevices(add, m, o, cb));
    return id;
  }

  async startFuota(id: string): Promise<void> {
    const req = new fuotaPb.StartFuotaDeploymentRequest();
    req.setId(id);
    await this.call((m, o, cb) => this.fuota.startDeployment(req, m, o, cb));
  }

  /** false : la campagne n'existait plus. */
  async deleteFuota(id: string): Promise<boolean> {
    const req = new fuotaPb.DeleteFuotaDeploymentRequest();
    req.setId(id);
    try {
      await this.call((m, o, cb) => this.fuota.deleteDeployment(req, m, o, cb));
      return true;
    } catch (e) {
      if (e instanceof ChirpstackError && e.code === GRPC_NOT_FOUND)
        return false;
      throw e;
    }
  }

  /** État de la campagne, objet par objet, et tâches en cours. */
  async getFuota(id: string): Promise<CsFuotaState | null> {
    const ts = (t?: { toDate(): Date }) => t?.toDate() ?? null;
    const get = new fuotaPb.GetFuotaDeploymentRequest();
    get.setId(id);
    let dep: fuotaPb.GetFuotaDeploymentResponse;
    try {
      dep = await this.call<fuotaPb.GetFuotaDeploymentResponse>((m, o, cb) =>
        this.fuota.getDeployment(get, m, o, cb),
      );
    } catch (e) {
      if (e instanceof ChirpstackError && e.code === GRPC_NOT_FOUND)
        return null;
      throw e;
    }
    const devices: CsFuotaState['devices'] = [];
    for (let offset = 0; ; offset += PAGE) {
      const req = new fuotaPb.ListFuotaDeploymentDevicesRequest();
      req.setFuotaDeploymentId(id);
      req.setLimit(PAGE);
      req.setOffset(offset);
      const res = await this.call<fuotaPb.ListFuotaDeploymentDevicesResponse>(
        (m, o, cb) => this.fuota.listDevices(req, m, o, cb),
      );
      for (const d of res.getResultList())
        devices.push({
          devEui: d.getDevEui().toLowerCase(),
          mcGroupSetupAt: ts(d.getMcGroupSetupCompletedAt()),
          fragSessionSetupAt: ts(d.getFragSessionSetupCompletedAt()),
          mcSessionAt: ts(d.getMcSessionCompletedAt()),
          fragStatusAt: ts(d.getFragStatusCompletedAt()),
          completedAt: ts(d.getCompletedAt()),
          error: d.getErrorMsg() || null,
        });
      if (offset + PAGE >= res.getTotalCount()) break;
    }
    const jreq = new fuotaPb.ListFuotaDeploymentJobsRequest();
    jreq.setFuotaDeploymentId(id);
    const jobs = await this.call<fuotaPb.ListFuotaDeploymentJobsResponse>(
      (m, o, cb) => this.fuota.listJobs(jreq, m, o, cb),
    );
    return {
      createdAt: ts(dep.getCreatedAt()),
      startedAt: ts(dep.getStartedAt()),
      completedAt: ts(dep.getCompletedAt()),
      devices,
      jobs: jobs.getJobsList().map((j) => ({
        job: j.getJob(),
        createdAt: ts(j.getCreatedAt()),
        completedAt: ts(j.getCompletedAt()),
        attempts: j.getAttemptCount(),
        maxRetries: j.getMaxRetryCount(),
        warning: j.getWarningMsg() || null,
        error: j.getErrorMsg() || null,
      })),
    };
  }

  // --- Objets ---

  private deviceMessage(d: CsDeviceInput) {
    const m = new devicePb.Device();
    m.setDevEui(d.devEui);
    m.setName(d.name);
    m.setDescription(d.description ?? '');
    m.setApplicationId(d.applicationId);
    m.setDeviceProfileId(d.deviceProfileId);
    m.setJoinEui(d.joinEui ?? '0000000000000000');
    m.setIsDisabled(d.disabled ?? false);
    return m;
  }

  async createDevice(d: CsDeviceInput): Promise<void> {
    const req = new devicePb.CreateDeviceRequest();
    req.setDevice(this.deviceMessage(d));
    await this.call((m, o, cb) => this.devices.create(req, m, o, cb));
  }

  async updateDevice(d: CsDeviceInput): Promise<void> {
    const req = new devicePb.UpdateDeviceRequest();
    req.setDevice(this.deviceMessage(d));
    await this.call((m, o, cb) => this.devices.update(req, m, o, cb));
  }

  /** Supprime l'objet ; true s'il existait. */
  async deleteDevice(devEui: string): Promise<boolean> {
    const req = new devicePb.DeleteDeviceRequest();
    req.setDevEui(devEui);
    try {
      await this.call((m, o, cb) => this.devices.delete(req, m, o, cb));
      return true;
    } catch (e) {
      if (e instanceof ChirpstackError && e.code === GRPC_NOT_FOUND)
        return false;
      throw e;
    }
  }

  async getDevice(devEui: string): Promise<CsDevice | null> {
    const req = new devicePb.GetDeviceRequest();
    req.setDevEui(devEui);
    try {
      const res = await this.call<devicePb.GetDeviceResponse>((m, o, cb) =>
        this.devices.get(req, m, o, cb),
      );
      const d = res.getDevice()!;
      const join = d.getJoinEui();
      return {
        devEui: d.getDevEui().toLowerCase(),
        name: d.getName(),
        description: d.getDescription(),
        applicationId: d.getApplicationId(),
        deviceProfileId: d.getDeviceProfileId(),
        joinEui: join && !/^0+$/.test(join) ? join.toLowerCase() : null,
        disabled: d.getIsDisabled(),
        lastSeenAt: res.getLastSeenAt()?.toDate() ?? null,
      };
    } catch (e) {
      if (e instanceof ChirpstackError && e.code === GRPC_NOT_FOUND)
        return null;
      throw e;
    }
  }

  /**
   * Clé OTAA. En LoRaWAN 1.0.x, ChirpStack attend l'AppKey dans le champ
   * NwkKey ; elle est aussi mise dans AppKey pour les objets 1.1.
   */
  async setDeviceKey(devEui: string, appKey: string): Promise<void> {
    const keys = new devicePb.DeviceKeys();
    keys.setDevEui(devEui);
    keys.setNwkKey(appKey);
    keys.setAppKey(appKey);
    // ChirpStack répond « erreur interne » (et non « existe déjà ») à une
    // création en double : on regarde d'abord si des clés existent.
    const get = new devicePb.GetDeviceKeysRequest();
    get.setDevEui(devEui);
    let exists = true;
    try {
      await this.call((m, o, cb) => this.devices.getKeys(get, m, o, cb));
    } catch (e) {
      if (!(e instanceof ChirpstackError && e.code === GRPC_NOT_FOUND)) throw e;
      exists = false;
    }
    if (exists) {
      const update = new devicePb.UpdateDeviceKeysRequest();
      update.setDeviceKeys(keys);
      await this.call((m, o, cb) => this.devices.updateKeys(update, m, o, cb));
    } else {
      const create = new devicePb.CreateDeviceKeysRequest();
      create.setDeviceKeys(keys);
      await this.call((m, o, cb) => this.devices.createKeys(create, m, o, cb));
    }
  }

  /** Session en cours (après un join), ou null. */
  async getActivation(devEui: string): Promise<CsActivation | null> {
    const req = new devicePb.GetDeviceActivationRequest();
    req.setDevEui(devEui);
    try {
      const res = await this.call<devicePb.GetDeviceActivationResponse>(
        (m, o, cb) => this.devices.getActivation(req, m, o, cb),
      );
      const a = res.getDeviceActivation();
      return a && a.getDevAddr()
        ? { devAddr: a.getDevAddr(), fCntUp: a.getFCntUp() }
        : null;
    } catch (e) {
      if (e instanceof ChirpstackError && e.code === GRPC_NOT_FOUND)
        return null;
      throw e;
    }
  }

  // --- File des ordres (downlink) ---

  async enqueueDownlink(d: CsDownlinkInput): Promise<string> {
    const item = new devicePb.DeviceQueueItem();
    item.setDevEui(d.devEui);
    item.setFPort(d.fPort);
    item.setConfirmed(d.confirmed);
    item.setData(new Uint8Array(d.data));
    item.setExpiresAt(timestampPb.Timestamp.fromDate(d.expiresAt));
    const req = new devicePb.EnqueueDeviceQueueItemRequest();
    req.setQueueItem(item);
    const res = await this.call<devicePb.EnqueueDeviceQueueItemResponse>(
      (m, o, cb) => this.devices.enqueue(req, m, o, cb),
    );
    return res.getId();
  }

  async flushDownlinks(devEui: string): Promise<void> {
    const req = new devicePb.FlushDeviceQueueRequest();
    req.setDevEui(devEui);
    await this.call((m, o, cb) => this.devices.flushQueue(req, m, o, cb));
  }

  async listDevices(applicationId: string): Promise<CsDevice[]> {
    const out: CsDevice[] = [];
    for (let offset = 0; ; offset += PAGE) {
      const req = new devicePb.ListDevicesRequest();
      req.setApplicationId(applicationId);
      req.setLimit(PAGE);
      req.setOffset(offset);
      const res = await this.call<devicePb.ListDevicesResponse>((m, o, cb) =>
        this.devices.list(req, m, o, cb),
      );
      for (const d of res.getResultList())
        out.push({
          devEui: d.getDevEui().toLowerCase(),
          name: d.getName(),
          description: d.getDescription(),
          applicationId,
          deviceProfileId: d.getDeviceProfileId(),
          deviceProfileName: d.getDeviceProfileName(),
          joinEui: null,
          disabled: false,
          lastSeenAt: d.getLastSeenAt()?.toDate() ?? null,
        });
      if (offset + PAGE >= res.getTotalCount()) return out;
    }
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

  /**
   * Locataire ChirpStack qui porte les passerelles du réseau, partagées par
   * tous les espaces. Créé au besoin.
   */
  async createGatewayTenant(name: string): Promise<string> {
    const t = new tenantPb.Tenant();
    t.setName(name);
    t.setDescription('Passerelles du réseau, gérées par SinusIoT');
    t.setCanHaveGateways(true);
    t.setPrivateGatewaysUp(false);
    t.setPrivateGatewaysDown(false);
    const req = new tenantPb.CreateTenantRequest();
    req.setTenant(t);
    const res = await this.call<tenantPb.CreateTenantResponse>((m, o, cb) =>
      this.tenants.create(req, m, o, cb),
    );
    return res.getId();
  }

  private gatewayPb(g: CsGatewayInput, tenantId: string): gatewayPb.Gateway {
    const gw = new gatewayPb.Gateway();
    gw.setGatewayId(g.id);
    gw.setName(g.name);
    gw.setDescription(g.description ?? '');
    gw.setTenantId(tenantId);
    gw.setStatsInterval(30);
    const loc = new commonPb.Location();
    loc.setLatitude(g.latitude ?? 0);
    loc.setLongitude(g.longitude ?? 0);
    loc.setAltitude(g.altitude ?? 0);
    loc.setSource(commonPb.LocationSource.CONFIG);
    gw.setLocation(loc);
    return gw;
  }

  async createGateway(g: CsGatewayInput): Promise<void> {
    if (!g.tenantId) throw new Error('locataire de la passerelle manquant');
    const req = new gatewayPb.CreateGatewayRequest();
    req.setGateway(this.gatewayPb(g, g.tenantId));
    await this.call((m, o, cb) => this.gateways.create(req, m, o, cb));
  }

  /** Modifie nom, description et position ; garde le locataire et les réglages. */
  async updateGateway(g: CsGatewayInput): Promise<void> {
    const get = new gatewayPb.GetGatewayRequest();
    get.setGatewayId(g.id);
    const cur = await this.call<gatewayPb.GetGatewayResponse>((m, o, cb) =>
      this.gateways.get(get, m, o, cb),
    );
    // On part de la passerelle existante pour garder ses autres réglages
    // (locataire, intervalle de statistiques, priorité, étiquettes).
    const gw = cur.getGateway()!;
    gw.setName(g.name);
    gw.setDescription(g.description ?? '');
    const loc = gw.getLocation() ?? new commonPb.Location();
    loc.setLatitude(g.latitude ?? 0);
    loc.setLongitude(g.longitude ?? 0);
    if (g.altitude !== undefined && g.altitude !== null)
      loc.setAltitude(g.altitude);
    loc.setSource(commonPb.LocationSource.CONFIG);
    gw.setLocation(loc);
    const req = new gatewayPb.UpdateGatewayRequest();
    req.setGateway(gw);
    await this.call((m, o, cb) => this.gateways.update(req, m, o, cb));
  }

  /** false : la passerelle n'existait pas. */
  async deleteGateway(id: string): Promise<boolean> {
    const req = new gatewayPb.DeleteGatewayRequest();
    req.setGatewayId(id);
    try {
      await this.call((m, o, cb) => this.gateways.delete(req, m, o, cb));
      return true;
    } catch (e) {
      if (e instanceof ChirpstackError && e.code === GRPC_NOT_FOUND)
        return false;
      throw e;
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
