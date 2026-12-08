import type {
  NetworkActivation,
  NetworkDevice,
  NetworkDeviceProfile,
  NetworkDriver,
} from './../src/network-servers/network-driver.js';

export const TOKEN = 'cle-api-chirpstack-de-test-0123456789';

/** Serveur réseau simulé, partagé par toutes les connexions ouvertes. */
export class FakeNetwork {
  tenants = new Map<string, string>();
  applications = new Map<string, { tenantId: string; name: string }>();
  profiles: NetworkDeviceProfile[] = [];
  devices = new Map<string, NetworkDevice>();
  keys = new Map<string, string>();
  activations = new Map<string, NetworkActivation>();
  rejectToken = false;
  down = false;
  /** Fait échouer l'enregistrement de la clé (test de compensation). */
  failKeys = false;
  private n = 0;

  reset() {
    this.tenants = new Map();
    this.applications = new Map();
    this.profiles = [];
    this.devices = new Map();
    this.keys = new Map();
    this.activations = new Map();
    this.rejectToken = false;
    this.down = false;
    this.failKeys = false;
  }

  driver(url: string, token: string): NetworkDriver {
    const guard = () => {
      if (this.down) throw new Error(`${url} injoignable`);
      if (this.rejectToken || token !== TOKEN) throw new Error('clé refusée');
    };
    const ok = <T>(v: T) => {
      guard();
      return Promise.resolve(v);
    };
    return {
      countTenants: () => ok(this.tenants.size),
      createTenant: (name) => {
        guard();
        const id = `t-${++this.n}`;
        this.tenants.set(id, name);
        return Promise.resolve(id);
      },
      tenantExists: (id) => Promise.resolve(this.tenants.has(id)),
      createApplication: (tenantId, name) => {
        guard();
        if (!this.tenants.has(tenantId)) throw new Error('locataire inconnu');
        const id = `a-${++this.n}`;
        this.applications.set(id, { tenantId, name });
        return Promise.resolve(id);
      },
      applicationExists: (id) => Promise.resolve(this.applications.has(id)),
      listDeviceProfiles: (tenantId) =>
        ok(
          this.profiles.filter(
            (p) => p.tenantId === null || p.tenantId === tenantId,
          ),
        ),
      createDevice: (d) => {
        guard();
        if (this.devices.has(d.devEui)) throw new Error('objet existant');
        if (!this.applications.has(d.applicationId))
          throw new Error('application inconnue');
        this.devices.set(d.devEui, {
          devEui: d.devEui,
          name: d.name,
          description: d.description ?? '',
          applicationId: d.applicationId,
          deviceProfileId: d.deviceProfileId,
          deviceProfileName: this.profiles.find(
            (p) => p.id === d.deviceProfileId,
          )?.name,
          joinEui: d.joinEui ?? null,
          disabled: d.disabled ?? false,
          lastSeenAt: null,
        });
        return Promise.resolve();
      },
      updateDevice: (d) => {
        guard();
        const cur = this.devices.get(d.devEui);
        if (!cur) throw new Error('objet introuvable');
        Object.assign(cur, {
          name: d.name,
          deviceProfileId: d.deviceProfileId,
          joinEui: d.joinEui ?? null,
          disabled: d.disabled ?? false,
        });
        return Promise.resolve();
      },
      deleteDevice: (devEui) => {
        guard();
        this.keys.delete(devEui);
        return Promise.resolve(this.devices.delete(devEui));
      },
      getDevice: (devEui) => ok(this.devices.get(devEui) ?? null),
      setDeviceKey: (devEui, appKey) => {
        guard();
        if (this.failKeys) throw new Error('clé rejetée');
        if (!this.devices.has(devEui)) throw new Error('objet introuvable');
        this.keys.set(devEui, appKey);
        return Promise.resolve();
      },
      getActivation: (devEui) => ok(this.activations.get(devEui) ?? null),
      listDevices: (applicationId) =>
        ok(
          [...this.devices.values()].filter(
            (d) => d.applicationId === applicationId,
          ),
        ),
      listGateways: () => Promise.resolve([]),
      createGatewayTenant: () => ok('t-passerelles'),
      createGateway: () => ok(undefined),
      updateGateway: () => ok(undefined),
      deleteGateway: () => ok(true),
      gatewayTraffic: () => Promise.resolve([]),
      close: () => undefined,
    };
  }
}
