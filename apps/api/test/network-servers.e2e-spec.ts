import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { hashPassword } from './../src/auth/password.js';
import { configureApp } from './../src/configure-app.js';
import {
  NetworkDrivers,
  type NetworkDeviceProfile,
  type NetworkDriver,
} from './../src/network-servers/network-driver.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

const PASSWORD = 'mot-de-passe-admin-123';
const TOKEN = 'cle-api-chirpstack-de-test-0123456789';

/** Serveur réseau simulé, partagé par toutes les connexions ouvertes. */
class FakeNetwork {
  tenants = new Map<string, string>();
  applications = new Map<string, { tenantId: string; name: string }>();
  profiles: NetworkDeviceProfile[] = [];
  rejectToken = false;
  down = false;
  private n = 0;

  driver(url: string, token: string): NetworkDriver {
    const guard = () => {
      if (this.down) throw new Error(`${url} injoignable`);
      if (this.rejectToken || token !== TOKEN) throw new Error('clé refusée');
    };
    return {
      countTenants: () => {
        guard();
        return Promise.resolve(this.tenants.size);
      },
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
      listDeviceProfiles: (tenantId) => {
        guard();
        return Promise.resolve(
          this.profiles.filter(
            (p) => p.tenantId === null || p.tenantId === tenantId,
          ),
        );
      },
      listGateways: () => Promise.resolve([]),
      gatewayTraffic: () => Promise.resolve([]),
      close: () => undefined,
    };
  }
}

describe('Serveurs réseau et raccordement des espaces (e2e)', () => {
  let app: INestApplication<App>;
  let http: ReturnType<typeof request>;
  let prisma: PrismaService;
  let root: Record<string, string>;
  const net = new FakeNetwork();

  beforeAll(async () => {
    process.env.SECRETS_KEY ??= 'cle-de-test-suffisamment-longue-pour-aes';
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(NetworkDrivers)
      .useValue({
        open: (url: string, token: string) => net.driver(url, token),
      })
      .compile();
    app = moduleFixture.createNestApplication();
    configureApp(app);
    await app.init();
    http = request(app.getHttpServer());
    prisma = app.get(PrismaService);
  });

  beforeEach(async () => {
    await prisma.$executeRawUnsafe(
      'TRUNCATE network_links, network_servers, devices, api_keys, memberships, users, tenants CASCADE',
    );
    Object.assign(net, {
      tenants: new Map(),
      applications: new Map(),
      profiles: [],
      rejectToken: false,
      down: false,
    });
    await prisma.user.create({
      data: {
        email: 'root@exemple.test',
        name: 'Root',
        isSuperAdmin: true,
        passwordHash: await hashPassword(PASSWORD),
      },
    });
    root = await login('root@exemple.test', PASSWORD);
  });

  afterAll(async () => {
    await app.close();
  });

  async function login(email: string, password: string) {
    const res = await http
      .post('/api/v1/auth/login')
      .send({ email, password })
      .expect(200);
    return { Authorization: `Bearer ${res.body.accessToken}` };
  }

  async function member(tenantId: string, email: string, role: string) {
    await http
      .post(`/api/v1/tenants/${tenantId}/members`)
      .set(root)
      .send({ email, role, name: 'Membre', password: 'mot-de-passe-123' })
      .expect(201);
    return login(email, 'mot-de-passe-123');
  }

  const addServer = (body: object) =>
    http.post('/api/v1/network-servers').set(root).send(body);

  it('ajoute des serveurs après vérification, masque la clé et gère le serveur par défaut', async () => {
    net.rejectToken = true;
    const refused = await addServer({
      name: 'Central',
      apiUrl: 'chirpstack:8080',
      apiToken: TOKEN,
    }).expect(400);
    expect(refused.body.message).toMatch(/clé refusée/);
    net.rejectToken = false;

    const central = (
      await addServer({
        name: 'Central',
        apiUrl: 'chirpstack:8080',
        apiToken: TOKEN,
      }).expect(201)
    ).body;
    expect(central).toMatchObject({
      isDefault: true,
      apiTokenHint: '••••6789',
    });
    expect(central.apiToken).toBeUndefined();
    const stored = await prisma.networkServer.findUniqueOrThrow({
      where: { id: central.id },
    });
    expect(stored.apiToken).not.toContain(TOKEN);

    const labo = (
      await addServer({
        name: 'Laboratoire',
        apiUrl: 'https://labo.exemple.test:443',
        apiToken: TOKEN,
        isDefault: true,
      }).expect(201)
    ).body;
    const list = await http
      .get('/api/v1/network-servers')
      .set(root)
      .expect(200);
    expect(
      list.body.map((s: { name: string; isDefault: boolean }) => [
        s.name,
        s.isDefault,
      ]),
    ).toEqual([
      ['Laboratoire', true],
      ['Central', false],
    ]);

    net.down = true;
    const check = await http
      .post(`/api/v1/network-servers/${labo.id}/check`)
      .set(root)
      .expect(200);
    expect(check.body).toMatchObject({
      ok: false,
      error: expect.stringMatching(/injoignable/),
    });
    net.down = false;

    await http
      .patch(`/api/v1/network-servers/${central.id}`)
      .set(root)
      .send({ isDefault: true })
      .expect(200);
    await http
      .delete(`/api/v1/network-servers/${labo.id}`)
      .set(root)
      .expect(204);

    // Réservé à l'opérateur de la plateforme.
    const t = (
      await http
        .post('/api/v1/tenants')
        .set(root)
        .send({ slug: 'alpha', name: 'Alpha' })
        .expect(201)
    ).body.id as string;
    const admin = await member(t, 'admin@exemple.test', 'ADMIN');
    await http.get('/api/v1/network-servers').set(admin).expect(403);
  });

  it('raccorde un espace, ses sous-espaces existants et futurs, et liste les profils', async () => {
    const server = (
      await addServer({
        name: 'Central',
        apiUrl: 'chirpstack:8080',
        apiToken: TOKEN,
      }).expect(201)
    ).body.id as string;
    net.profiles = [
      {
        id: 'p-global',
        name: 'Classe A EU868',
        region: 'EU868',
        macVersion: '1.0.3',
        supportsOtaa: true,
        supportsClassB: false,
        supportsClassC: false,
        tenantId: null,
      },
    ];
    const uni = (
      await http
        .post('/api/v1/tenants')
        .set(root)
        .send({ slug: 'univ', name: 'Université' })
        .expect(201)
    ).body.id as string;
    const admin = await member(uni, 'admin@exemple.test', 'ADMIN');
    const before = (
      await http
        .post(`/api/v1/tenants/${uni}/subtenants`)
        .set(admin)
        .send({ slug: 'cours-a', name: 'Cours A' })
        .expect(201)
    ).body.id as string;

    // Seul l'opérateur raccorde un espace principal.
    await http
      .put(`/api/v1/tenants/${uni}/network`)
      .set(admin)
      .send({})
      .expect(403);
    // Un sous-espace attend son parent.
    await http
      .put(`/api/v1/tenants/${before}/network`)
      .set(admin)
      .send({})
      .expect(409);

    const linked = await http
      .put(`/api/v1/tenants/${uni}/network`)
      .set(root)
      .send({})
      .expect(200);
    expect(linked.body).toMatchObject({
      linked: true,
      link: { networkServer: { id: server, name: 'Central' } },
    });
    const csTenant = linked.body.link.externalTenantId as string;
    expect(net.tenants.get(csTenant)).toBe('Université (univ)');
    await http
      .put(`/api/v1/tenants/${uni}/network`)
      .set(root)
      .send({})
      .expect(409);

    // Le sous-espace existant a reçu son application dans le même locataire.
    const sub = await http
      .get(`/api/v1/tenants/${before}/network`)
      .set(admin)
      .expect(200);
    expect(sub.body).toMatchObject({
      isSubtenant: true,
      linked: true,
      parentLinked: true,
    });
    expect(sub.body.link.externalTenantId).toBe(csTenant);
    expect(net.applications.get(sub.body.link.externalApplicationId)).toEqual({
      tenantId: csTenant,
      name: 'Cours A',
    });

    // Un nouveau sous-espace est raccordé dès sa création.
    const after = (
      await http
        .post(`/api/v1/tenants/${uni}/subtenants`)
        .set(admin)
        .send({ slug: 'cours-b', name: 'Cours B' })
        .expect(201)
    ).body.id as string;
    expect(
      (await http.get(`/api/v1/tenants/${after}/network`).set(admin)).body
        .linked,
    ).toBe(true);
    expect(net.applications.size).toBe(3);

    // Profils : un étudiant opérateur du cours les voit, un lecteur non.
    const student = await member(after, 'etu@exemple.test', 'OPERATOR');
    const profiles = await http
      .get(`/api/v1/tenants/${after}/network/device-profiles`)
      .set(student)
      .expect(200);
    expect(profiles.body.map((p: { name: string }) => p.name)).toEqual([
      'Classe A EU868',
    ]);
    const viewer = await member(after, 'v@exemple.test', 'VIEWER');
    await http
      .get(`/api/v1/tenants/${after}/network/device-profiles`)
      .set(viewer)
      .expect(403);

    // Serveur injoignable à la création d'un sous-espace : créé quand même, à raccorder ensuite.
    net.down = true;
    const late = (
      await http
        .post(`/api/v1/tenants/${uni}/subtenants`)
        .set(admin)
        .send({ slug: 'cours-c', name: 'Cours C' })
        .expect(201)
    ).body.id as string;
    expect(
      (await http.get(`/api/v1/tenants/${late}/network`).set(admin)).body
        .linked,
    ).toBe(false);
    const failed = await http
      .put(`/api/v1/tenants/${late}/network`)
      .set(admin)
      .send({})
      .expect(502);
    expect(failed.body.message).toMatch(/serveur réseau/);
    net.down = false;
    await http
      .put(`/api/v1/tenants/${late}/network`)
      .set(admin)
      .send({})
      .expect(200);

    // Serveur utilisé : suppression refusée ; détachement par l'opérateur.
    await http
      .delete(`/api/v1/network-servers/${server}`)
      .set(root)
      .expect(409);
    await http.delete(`/api/v1/tenants/${uni}/network`).set(admin).expect(403);
    await http.delete(`/api/v1/tenants/${uni}/network`).set(root).expect(204);
    expect(await prisma.networkLink.count()).toBe(0);
    await http
      .delete(`/api/v1/network-servers/${server}`)
      .set(root)
      .expect(204);
  });

  it('refuse de raccorder sans serveur réseau', async () => {
    const t = (
      await http
        .post('/api/v1/tenants')
        .set(root)
        .send({ slug: 'seul', name: 'Seul' })
        .expect(201)
    ).body.id as string;
    const res = await http
      .put(`/api/v1/tenants/${t}/network`)
      .set(root)
      .send({})
      .expect(400);
    expect(res.body.message).toMatch(/aucun serveur réseau/);
  });
});
