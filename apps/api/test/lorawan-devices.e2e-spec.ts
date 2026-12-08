import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { hashPassword } from './../src/auth/password.js';
import { configureApp } from './../src/configure-app.js';
import { NetworkDrivers } from './../src/network-servers/network-driver.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { FakeNetwork, TOKEN } from './fake-network.js';

const PASSWORD = 'mot-de-passe-admin-123';
const KEY = '00112233445566778899aabbccddeeff';
const PROFILE = '11111111-1111-4111-8111-111111111111';
const OTHER_PROFILE = '22222222-2222-4222-8222-222222222222';
const FOREIGN_PROFILE = '33333333-3333-4333-8333-333333333333';

const profile = (id: string, name: string, tenantId: string | null) => ({
  id,
  name,
  region: 'EU868',
  macVersion: '1.0.3',
  supportsOtaa: true,
  supportsClassB: false,
  supportsClassC: false,
  tenantId,
});

describe('Objets LoRaWAN gérés depuis SinusIoT (e2e)', () => {
  let app: INestApplication<App>;
  let http: ReturnType<typeof request>;
  let prisma: PrismaService;
  let root: Record<string, string>;
  let admin: Record<string, string>;
  let operator: Record<string, string>;
  let viewer: Record<string, string>;
  let uni: string;
  let app0: string;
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
      'TRUNCATE network_links, network_servers, devices, unknown_devices, api_keys, memberships, users, tenants CASCADE',
    );
    net.reset();
    net.profiles = [
      profile(PROFILE, 'Classe A EU868', null),
      profile(OTHER_PROFILE, 'Classe C EU868', null),
      profile(FOREIGN_PROFILE, 'Profil d’un autre locataire', 'ailleurs'),
    ];
    await prisma.user.create({
      data: {
        email: 'root@exemple.test',
        name: 'Root',
        isSuperAdmin: true,
        passwordHash: await hashPassword(PASSWORD),
      },
    });
    root = await login('root@exemple.test', PASSWORD);
    await http
      .post('/api/v1/network-servers')
      .set(root)
      .send({ name: 'Central', apiUrl: 'chirpstack:8080', apiToken: TOKEN })
      .expect(201);
    uni = (
      await http
        .post('/api/v1/tenants')
        .set(root)
        .send({ slug: 'univ', name: 'Université' })
        .expect(201)
    ).body.id as string;
    admin = await member(uni, 'admin@exemple.test', 'ADMIN');
    operator = await member(uni, 'op@exemple.test', 'OPERATOR');
    viewer = await member(uni, 'lecteur@exemple.test', 'VIEWER');
    const linked = await http
      .put(`/api/v1/tenants/${uni}/network`)
      .set(root)
      .send({})
      .expect(200);
    app0 = linked.body.link.externalApplicationId as string;
  });

  afterAll(async () => {
    // Les autres suites démarrent sans SECRETS_KEY : ne pas leur laisser de
    // serveur réseau chiffré avec cette clé.
    await prisma.$executeRawUnsafe(
      'TRUNCATE network_links, network_servers CASCADE',
    );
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

  const create = (
    tenantId: string,
    devEui: string,
    lorawan: object | undefined,
    as = admin,
  ) =>
    http
      .post(`/api/v1/tenants/${tenantId}/devices`)
      .set(as)
      .send({
        name: `Capteur ${devEui.slice(-4)}`,
        source: 'chirpstack',
        externalId: devEui,
        lorawan,
      });

  it('crée l’objet et sa clé dans le serveur réseau en une seule saisie', async () => {
    const res = await create(uni, 'A84041000181C2E1', {
      deviceProfileId: PROFILE,
      appKey: KEY.toUpperCase(),
      joinEui: '70B3D57ED0000000',
    }).expect(201);
    expect(res.body).toMatchObject({
      externalId: 'a84041000181c2e1',
      networkManaged: true,
      networkProfileId: PROFILE,
      joinEui: '70b3d57ed0000000',
    });
    expect(net.devices.get('a84041000181c2e1')).toMatchObject({
      applicationId: app0,
      deviceProfileId: PROFILE,
      joinEui: '70b3d57ed0000000',
      disabled: false,
    });
    expect(net.keys.get('a84041000181c2e1')).toBe(KEY);

    // L'état côté réseau, avec la session une fois l'objet joint.
    net.activations.set('a84041000181c2e1', {
      devAddr: '01020304',
      fCntUp: 12,
    });
    const status = await http
      .get(`/api/v1/devices/${res.body.id}/lorawan`)
      .set(viewer)
      .expect(200);
    expect(status.body).toMatchObject({
      linked: true,
      managed: true,
      present: true,
      inSpaceApplication: true,
      deviceProfileId: PROFILE,
      activation: { devAddr: '01020304', fCntUp: 12 },
      networkServer: { name: 'Central' },
    });
    expect(JSON.stringify(status.body)).not.toContain(KEY);
  });

  it('refuse les paramètres invalides sans rien créer', async () => {
    await create(uni, 'a84041000181c2e2', {
      deviceProfileId: PROFILE,
      appKey: 'trop-courte',
    }).expect(400);
    await create(uni, 'a84041000181c2e2', {
      deviceProfileId: FOREIGN_PROFILE,
      appKey: KEY,
    }).expect(400);
    await http
      .post(`/api/v1/tenants/${uni}/devices`)
      .set(admin)
      .send({
        name: 'Direct',
        source: 'direct',
        externalId: 'abc',
        lorawan: { deviceProfileId: PROFILE, appKey: KEY },
      })
      .expect(400);
    // Le DevEUI existe déjà dans le serveur réseau : il faut l'importer.
    net.devices.set('a84041000181c2e3', {
      devEui: 'a84041000181c2e3',
      name: 'Existant',
      description: '',
      applicationId: app0,
      deviceProfileId: PROFILE,
      joinEui: null,
      disabled: false,
      lastSeenAt: null,
    });
    const dup = await create(uni, 'a84041000181c2e3', {
      deviceProfileId: PROFILE,
      appKey: KEY,
    }).expect(409);
    expect(dup.body.message).toMatch(/importez-le/);
    // Lecteur : pas de création.
    await create(
      uni,
      'a84041000181c2e4',
      { deviceProfileId: PROFILE, appKey: KEY },
      viewer,
    ).expect(403);
    expect(await prisma.device.count()).toBe(0);
    expect([...net.devices.keys()]).toEqual(['a84041000181c2e3']);
  });

  it('retire l’objet du serveur réseau si la clé est refusée, et exige un espace raccordé', async () => {
    net.failKeys = true;
    const res = await create(uni, 'a84041000181c2e5', {
      deviceProfileId: PROFILE,
      appKey: KEY,
    }).expect(502);
    expect(res.body.message).toMatch(/clé rejetée/);
    expect(net.devices.size).toBe(0);
    expect(await prisma.device.count()).toBe(0);
    net.failKeys = false;

    const solo = (
      await http
        .post('/api/v1/tenants')
        .set(root)
        .send({ slug: 'solo', name: 'Solo' })
        .expect(201)
    ).body.id as string;
    const r = await create(
      solo,
      'a84041000181c2e6',
      { deviceProfileId: PROFILE, appKey: KEY },
      root,
    ).expect(409);
    expect(r.body.message).toMatch(/non raccordé/);
  });

  it('reporte les modifications, change la clé et supprime des deux côtés', async () => {
    const id = (
      await create(uni, 'a84041000181c2e7', {
        deviceProfileId: PROFILE,
        appKey: KEY,
      }).expect(201)
    ).body.id as string;

    await http
      .patch(`/api/v1/devices/${id}`)
      .set(operator)
      .send({
        name: 'Station météo',
        enabled: false,
        lorawan: {
          deviceProfileId: OTHER_PROFILE,
          joinEui: '0102030405060708',
        },
      })
      .expect(200);
    expect(net.devices.get('a84041000181c2e7')).toMatchObject({
      name: 'Station météo',
      disabled: true,
      deviceProfileId: OTHER_PROFILE,
      joinEui: '0102030405060708',
    });
    await http
      .patch(`/api/v1/devices/${id}`)
      .set(operator)
      .send({ lorawan: { deviceProfileId: FOREIGN_PROFILE } })
      .expect(400);

    // Serveur réseau injoignable : rien ne change dans SinusIoT.
    net.down = true;
    await http
      .patch(`/api/v1/devices/${id}`)
      .set(operator)
      .send({ name: 'Autre nom' })
      .expect(502);
    net.down = false;
    expect(
      (await prisma.device.findUniqueOrThrow({ where: { id } })).name,
    ).toBe('Station météo');

    const newKey = 'ffeeddccbbaa99887766554433221100';
    await http
      .put(`/api/v1/devices/${id}/lorawan/key`)
      .set(viewer)
      .send({ appKey: newKey })
      .expect(403);
    await http
      .put(`/api/v1/devices/${id}/lorawan/key`)
      .set(operator)
      .send({ appKey: newKey.toUpperCase() })
      .expect(204);
    expect(net.keys.get('a84041000181c2e7')).toBe(newKey);

    await http.delete(`/api/v1/devices/${id}`).set(admin).expect(204);
    expect(net.devices.has('a84041000181c2e7')).toBe(false);
  });

  it('laisse intact un objet déclaré sans gestion réseau', async () => {
    const id = (await create(uni, 'a84041000181c2e8', undefined).expect(201))
      .body.id as string;
    net.devices.set('a84041000181c2e8', {
      devEui: 'a84041000181c2e8',
      name: 'Géré dans ChirpStack',
      description: '',
      applicationId: app0,
      deviceProfileId: PROFILE,
      joinEui: null,
      disabled: false,
      lastSeenAt: null,
    });
    await http
      .patch(`/api/v1/devices/${id}`)
      .set(admin)
      .send({ lorawan: { deviceProfileId: OTHER_PROFILE } })
      .expect(409);
    await http
      .patch(`/api/v1/devices/${id}`)
      .set(admin)
      .send({ name: 'Renommé' })
      .expect(200);
    expect(net.devices.get('a84041000181c2e8')?.name).toBe(
      'Géré dans ChirpStack',
    );
    await http.delete(`/api/v1/devices/${id}`).set(admin).expect(204);
    expect(net.devices.has('a84041000181c2e8')).toBe(true);
  });

  it('rapproche les deux côtés et importe dans la limite du quota', async () => {
    await create(uni, 'a84041000181c2e9', {
      deviceProfileId: PROFILE,
      appKey: KEY,
    }).expect(201);
    // Déclaré dans SinusIoT mais absent du réseau.
    await create(uni, 'a84041000181c2ea', undefined).expect(201);
    // Présents seulement dans le réseau.
    for (const eui of [
      'b000000000000001',
      'b000000000000002',
      'b000000000000003',
    ])
      net.devices.set(eui, {
        devEui: eui,
        name: `Ancien ${eui.slice(-1)}`,
        description: '',
        applicationId: app0,
        deviceProfileId: PROFILE,
        deviceProfileName: 'Classe A EU868',
        joinEui: null,
        disabled: false,
        lastSeenAt: new Date('2026-12-01T10:00:00Z'),
      });
    // Un autre espace a déjà déclaré l'un d'eux.
    const other = (
      await http
        .post('/api/v1/tenants')
        .set(root)
        .send({ slug: 'autre', name: 'Autre' })
        .expect(201)
    ).body.id as string;
    await create(other, 'b000000000000003', undefined, root).expect(201);
    await prisma.unknownDevice.create({
      data: { source: 'chirpstack', externalId: 'b000000000000001' },
    });

    await http
      .get(`/api/v1/tenants/${uni}/lorawan/reconciliation`)
      .set(operator)
      .expect(403);
    const rec = await http
      .get(`/api/v1/tenants/${uni}/lorawan/reconciliation`)
      .set(admin)
      .expect(200);
    expect(rec.body).toMatchObject({
      networkServer: 'Central',
      inBoth: 1,
      driftCount: 4,
      onlyInPlatform: [{ devEui: 'a84041000181c2ea', managed: false }],
    });
    expect(
      rec.body.onlyInNetwork.map(
        (d: { devEui: string; importable: boolean }) => [
          d.devEui,
          d.importable,
        ],
      ),
    ).toEqual([
      ['b000000000000001', true],
      ['b000000000000002', true],
      ['b000000000000003', false],
    ]);
    const link = await prisma.networkLink.findUniqueOrThrow({
      where: { tenantId: uni },
    });
    expect(link.driftCount).toBe(4);
    expect(link.reconciledAt).not.toBeNull();

    // Quota : 3 objets au plus dans l'espace (2 déjà déclarés).
    await prisma.tenant.update({ where: { id: uni }, data: { maxDevices: 3 } });
    const imp = await http
      .post(`/api/v1/tenants/${uni}/lorawan/import`)
      .set(admin)
      .send({
        devEuis: [
          'B000000000000001',
          'b000000000000002',
          'b000000000000003',
          'c000000000000009',
        ],
      })
      .expect(200);
    expect(imp.body.imported).toEqual(['b000000000000001']);
    expect(
      imp.body.skipped.map((s: { devEui: string; reason: string }) => s.devEui),
    ).toEqual(['b000000000000002', 'b000000000000003', 'c000000000000009']);
    expect(imp.body.skipped[0].reason).toMatch(/quota/);
    const imported = await prisma.device.findFirstOrThrow({
      where: { externalId: 'b000000000000001' },
    });
    expect(imported).toMatchObject({
      tenantId: uni,
      name: 'Ancien 1',
      networkManaged: true,
      networkProfileId: PROFILE,
    });
    expect(await prisma.unknownDevice.count()).toBe(0);
  });
});
