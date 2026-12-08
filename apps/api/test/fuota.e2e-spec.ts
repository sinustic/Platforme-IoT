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

describe('Mises à jour par radio, FUOTA (e2e)', () => {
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
      'TRUNCATE fuota_campaigns, network_links, network_servers, devices, unknown_devices, api_keys, memberships, users, tenants CASCADE',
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

  const createDevice = async (devEui: string, profileId = PROFILE) =>
    (
      await create(uni, devEui, {
        deviceProfileId: profileId,
        appKey: KEY,
      }).expect(201)
    ).body.id as string;

  const campaign = (
    as: Record<string, string>,
    fields: Record<string, string>,
    file?: Buffer,
  ) => {
    let req = http.post(`/api/v1/tenants/${uni}/fuota`).set(as);
    for (const [k, v] of Object.entries(fields)) req = req.field(k, v);
    if (file) req = req.attach('firmware', file, 'capteur-v2.bin');
    return req;
  };

  it('prépare, lance, suit et supprime une campagne', async () => {
    net.fuotaProfiles.add(PROFILE);
    net.fuotaProfiles.add(FOREIGN_PROFILE);
    const offered = await http
      .get(`/api/v1/tenants/${uni}/fuota/profiles`)
      .set(viewer)
      .expect(200);
    expect(offered.body.map((p: { id: string }) => p.id)).toEqual([PROFILE]);
    const a = await createDevice('a84041000181f001');
    const b = await createDevice('a84041000181f002');
    const firmware = Buffer.alloc(4096, 7);

    // Lecteur et opérateur ne lancent pas de campagne.
    await campaign(
      operator,
      { name: 'v2', deviceProfileId: PROFILE, deviceIds: a },
      firmware,
    ).expect(403);
    await campaign(admin, {
      name: 'v2',
      deviceProfileId: PROFILE,
      deviceIds: a,
    }).expect(400);

    const created = await campaign(
      admin,
      {
        name: 'Capteurs v2.0',
        deviceProfileId: PROFILE,
        deviceIds: JSON.stringify([a, b]),
        redundancyPercent: '30',
      },
      firmware,
    ).expect(201);
    expect(created.body).toMatchObject({
      name: 'Capteurs v2.0',
      firmwareName: 'capteur-v2.bin',
      firmwareSize: 4096,
      multicastClass: 'C',
      redundancyPercent: 30,
      deviceCount: 2,
      startedAt: null,
    });
    expect(created.body.externalId).toBeUndefined();
    const [remote] = [...net.fuotas.values()];
    expect(remote).toMatchObject({
      applicationId: app0,
      deviceProfileId: PROFILE,
      multicastFrequency: 869_525_000,
      multicastDr: 0,
      devEuis: ['a84041000181f001', 'a84041000181f002'],
    });
    expect(remote.payload.length).toBe(4096);

    const id = created.body.id as string;
    const draft = await http.get(`/api/v1/fuota/${id}`).set(viewer).expect(200);
    expect(draft.body).toMatchObject({
      status: 'DRAFT',
      devices: [{ steps: 0 }, { steps: 0 }],
    });

    await http.post(`/api/v1/fuota/${id}/start`).set(operator).expect(403);
    await http.post(`/api/v1/fuota/${id}/start`).set(admin).expect(200);
    await http.post(`/api/v1/fuota/${id}/start`).set(admin).expect(409);

    // ChirpStack avance : un objet a fini, l'autre a échoué.
    const st = remote.state;
    const t = new Date();
    Object.assign(st.devices[0], {
      mcGroupSetupAt: t,
      fragSessionSetupAt: t,
      mcSessionAt: t,
      fragStatusAt: t,
      completedAt: t,
    });
    Object.assign(st.devices[1], {
      mcGroupSetupAt: t,
      error: 'pas de réponse',
    });
    const running = await http
      .get(`/api/v1/fuota/${id}`)
      .set(viewer)
      .expect(200);
    expect(running.body.status).toBe('RUNNING');
    expect(running.body.devices).toMatchObject([
      { deviceId: a, name: 'Capteur f001', steps: 4 },
      { deviceId: b, steps: 1, error: 'pas de réponse' },
    ]);
    st.completedAt = new Date();
    expect(
      (await http.get(`/api/v1/fuota/${id}`).set(viewer)).body.status,
    ).toBe('DONE');

    const list = await http
      .get(`/api/v1/tenants/${uni}/fuota`)
      .set(viewer)
      .expect(200);
    expect(list.body).toHaveLength(1);

    await http.delete(`/api/v1/fuota/${id}`).set(operator).expect(403);
    await http.delete(`/api/v1/fuota/${id}`).set(admin).expect(204);
    expect(net.fuotas.size).toBe(0);
    await http.get(`/api/v1/fuota/${id}`).set(admin).expect(404);
  });

  it('refuse un profil sans FUOTA, des objets mal choisis et un fichier trop gros', async () => {
    const a = await createDevice('a84041000181f003');
    const other = await createDevice('a84041000181f004', OTHER_PROFILE);
    const firmware = Buffer.alloc(100, 1);
    const fields = { name: 'v3', deviceProfileId: PROFILE, deviceIds: a };

    const noFuota = await campaign(admin, fields, firmware).expect(400);
    expect(noFuota.body.message).toMatch(/TS004/);
    net.fuotaProfiles.add(PROFILE);

    const mixed = await campaign(
      admin,
      { ...fields, deviceIds: `${a},${other}` },
      firmware,
    ).expect(400);
    expect(mixed.body.message).toMatch(/autre profil/);

    // Objet d'un autre espace.
    const solo = (
      await http
        .post('/api/v1/tenants')
        .set(root)
        .send({ slug: 'solo', name: 'Solo' })
        .expect(201)
    ).body.id as string;
    const foreign = (
      await http
        .post(`/api/v1/tenants/${solo}/devices`)
        .set(root)
        .send({ name: 'x', source: 'direct', externalId: 'x' })
        .expect(201)
    ).body.id as string;
    await campaign(admin, { ...fields, deviceIds: foreign }, firmware).expect(
      400,
    );

    await campaign(admin, fields, Buffer.alloc(512 * 1024 + 1)).expect(413);
    expect(net.fuotas.size).toBe(0);
    expect(await prisma.fuotaCampaign.count()).toBe(0);
  });
});
