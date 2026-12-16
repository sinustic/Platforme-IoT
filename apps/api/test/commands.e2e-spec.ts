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
const EUI = 'a84041000181c001';
const CS = { Authorization: `Bearer ${process.env.INGEST_CHIRPSTACK_TOKEN}` };

describe('Ordres aux objets (e2e)', () => {
  let app: INestApplication<App>;
  let http: ReturnType<typeof request>;
  let prisma: PrismaService;
  let root: Record<string, string>;
  let admin: Record<string, string>;
  let operator: Record<string, string>;
  let viewer: Record<string, string>;
  let stranger: Record<string, string>;
  let key: Record<string, string>;
  let farm: string;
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
      'TRUNCATE device_commands, command_templates, network_links, network_servers, devices, unknown_devices, api_keys, memberships, users, tenants CASCADE',
    );
    net.reset();
    net.profiles = [
      {
        id: PROFILE,
        name: 'Classe A EU868',
        region: 'EU868',
        macVersion: '1.0.3',
        supportsOtaa: true,
        supportsClassB: false,
        supportsClassC: false,
        tenantId: null,
      },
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
    farm = await tenant('ferme', 'Ferme');
    admin = await member(farm, 'admin@exemple.test', 'ADMIN');
    operator = await member(farm, 'op@exemple.test', 'OPERATOR');
    viewer = await member(farm, 'lecteur@exemple.test', 'VIEWER');
    const other = await tenant('autre', 'Autre');
    stranger = await member(other, 'autre@exemple.test', 'ADMIN');
    await http
      .put(`/api/v1/tenants/${farm}/network`)
      .set(root)
      .send({})
      .expect(200);
    const k = await http
      .post(`/api/v1/tenants/${farm}/api-keys`)
      .set(root)
      .send({ name: 'application' })
      .expect(201);
    key = { 'X-API-Key': k.body.key as string };
  });

  afterAll(async () => {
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

  async function tenant(slug: string, name: string) {
    return (
      await http
        .post('/api/v1/tenants')
        .set(root)
        .send({ slug, name })
        .expect(201)
    ).body.id as string;
  }

  async function member(tenantId: string, email: string, role: string) {
    await http
      .post(`/api/v1/tenants/${tenantId}/members`)
      .set(root)
      .send({ email, role, name: 'Membre', password: 'mot-de-passe-123' })
      .expect(201);
    return login(email, 'mot-de-passe-123');
  }

  async function lorawanDevice(devEui = EUI) {
    return (
      await http
        .post(`/api/v1/tenants/${farm}/devices`)
        .set(admin)
        .send({
          name: 'Pompe du forage',
          source: 'chirpstack',
          externalId: devEui,
          lorawan: { deviceProfileId: PROFILE, appKey: KEY },
        })
        .expect(201)
    ).body.id as string;
  }

  async function directDevice(source = 'direct') {
    return (
      await http
        .post(`/api/v1/tenants/${farm}/devices`)
        .set(admin)
        .send({
          name: 'Automate',
          source,
          externalId: source === 'lns' ? 'a84041000181c0ff' : 'automate-01',
        })
        .expect(201)
    ).body.id as string;
  }

  async function templates() {
    const pump = await http
      .post(`/api/v1/tenants/${farm}/command-templates`)
      .set(admin)
      .send({ name: 'Démarrer la pompe', fPort: 10, payloadHex: '01' })
      .expect(201);
    const rate = await http
      .post(`/api/v1/tenants/${farm}/command-templates`)
      .set(admin)
      .send({
        name: 'Cadence de mesure',
        fPort: 11,
        payloadHex: '02',
        confirmed: true,
        param: {
          label: 'Cadence',
          unit: 'min',
          type: 'u16',
          min: 1,
          max: 1440,
        },
      })
      .expect(201);
    return { pump: pump.body.id as string, rate: rate.body.id as string };
  }

  const event = (name: string, body: object) =>
    http
      .post(`/api/v1/ingest/chirpstack?event=${name}`)
      .set(CS)
      .send({ deviceInfo: { devEui: EUI }, ...body })
      .expect(202);

  const queueItem = async (commandId: string) =>
    (await prisma.deviceCommand.findUniqueOrThrow({ where: { id: commandId } }))
      .externalId!;

  it('gère les modèles d’ordres (administrateur seulement)', async () => {
    const { rate } = await templates();
    await http
      .post(`/api/v1/tenants/${farm}/command-templates`)
      .set(operator)
      .send({ name: 'x', fPort: 1, payloadHex: '00' })
      .expect(403);
    await http
      .post(`/api/v1/tenants/${farm}/command-templates`)
      .set(admin)
      .send({ name: 'Démarrer la pompe', fPort: 10, payloadHex: '01' })
      .expect(409);
    const bad = await http
      .post(`/api/v1/tenants/${farm}/command-templates`)
      .set(admin)
      .send({
        name: 'x',
        fPort: 1,
        payloadHex: '',
        param: { label: 'x', type: 'u8', min: 0, max: 300 },
      })
      .expect(400);
    expect(bad.body.message).toMatch(/u8/);
    await http
      .post(`/api/v1/tenants/${farm}/command-templates`)
      .set(admin)
      .send({ name: 'x', fPort: 300, payloadHex: '00' })
      .expect(400);

    const list = await http
      .get(`/api/v1/tenants/${farm}/command-templates`)
      .set(viewer)
      .expect(200);
    expect(list.body.map((t: { name: string }) => t.name)).toEqual([
      'Cadence de mesure',
      'Démarrer la pompe',
    ]);
    const updated = await http
      .put(`/api/v1/command-templates/${rate}`)
      .set(admin)
      .send({ name: 'Cadence', fPort: 11, payloadHex: '02' })
      .expect(200);
    expect(updated.body.param).toBeNull();
    await http
      .delete(`/api/v1/command-templates/${rate}`)
      .set(stranger)
      .expect(404);
    await http
      .delete(`/api/v1/command-templates/${rate}`)
      .set(admin)
      .expect(204);
  });

  it('envoie un ordre LoRaWAN par la file de ChirpStack et suit son accusé', async () => {
    const { pump, rate } = await templates();
    const id = await lorawanDevice();

    await http
      .post(`/api/v1/devices/${id}/commands`)
      .set(viewer)
      .send({ templateId: pump })
      .expect(403);
    await http
      .post(`/api/v1/devices/${id}/commands`)
      .set(stranger)
      .send({ templateId: pump })
      .expect(404);
    const missing = await http
      .post(`/api/v1/devices/${id}/commands`)
      .set(operator)
      .send({ templateId: rate })
      .expect(400);
    expect(missing.body.message).toMatch(/valeur manquante/);
    await http
      .post(`/api/v1/devices/${id}/commands`)
      .set(operator)
      .send({ templateId: rate, value: 5000 })
      .expect(400);

    const sent = await http
      .post(`/api/v1/devices/${id}/commands`)
      .set(operator)
      .send({ templateId: rate, value: 15 })
      .expect(201);
    expect(sent.body).toMatchObject({
      label: 'Cadence de mesure',
      value: 15,
      transport: 'lorawan',
      fPort: 11,
      payloadHex: '02000f',
      confirmed: true,
      status: 'QUEUED',
    });
    expect(sent.body.externalId).toBeUndefined();
    const queued = net.queues.get(EUI)!;
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({ fPort: 11, confirmed: true });
    expect(queued[0].data.toString('hex')).toBe('02000f');
    const ttl = queued[0].expiresAt.getTime() - Date.now();
    expect(ttl).toBeGreaterThan(23 * 3600_000);

    const qid = await queueItem(sent.body.id);
    await event('txack', { queueItemId: qid, fCntDown: 3 });
    let got = await http
      .get(`/api/v1/commands/${sent.body.id}`)
      .set(viewer)
      .expect(200);
    expect(got.body.status).toBe('SENT');
    expect(got.body.sentAt).not.toBeNull();
    await event('ack', { queueItemId: qid, acknowledged: true });
    got = await http.get(`/api/v1/commands/${sent.body.id}`).set(viewer);
    expect(got.body.status).toBe('DELIVERED');

    // Sans accusé de l'objet (champ absent du JSON quand il vaut false).
    const second = await http
      .post(`/api/v1/devices/${id}/commands`)
      .set(operator)
      .send({ templateId: rate, value: 60 })
      .expect(201);
    await event('ack', { queueItemId: await queueItem(second.body.id) });
    got = await http.get(`/api/v1/commands/${second.body.id}`).set(viewer);
    expect(got.body).toMatchObject({ status: 'FAILED' });
    expect(got.body.error).toMatch(/accusé/);

    // Échéance et erreur signalées par le journal de ChirpStack.
    const third = await http
      .post(`/api/v1/devices/${id}/commands`)
      .set(operator)
      .send({ templateId: pump })
      .expect(201);
    await event('log', {
      level: 'ERROR',
      code: 'EXPIRED',
      description: 'Device queue-item discarded because it has expired',
      context: { queue_item_id: await queueItem(third.body.id) },
    });
    // Un événement d'un autre objet ne touche pas l'ordre.
    const fourth = await http
      .post(`/api/v1/devices/${id}/commands`)
      .set(operator)
      .send({ templateId: pump })
      .expect(201);
    await http
      .post('/api/v1/ingest/chirpstack?event=txack')
      .set(CS)
      .send({
        deviceInfo: { devEui: 'ffffffffffffffff' },
        queueItemId: await queueItem(fourth.body.id),
      })
      .expect(202, { accepted: false });

    const history = await http
      .get(`/api/v1/devices/${id}/commands`)
      .set(viewer)
      .expect(200);
    expect(history.body.map((c: { status: string }) => c.status)).toEqual([
      'QUEUED',
      'EXPIRED',
      'FAILED',
      'DELIVERED',
    ]);
    expect(history.body[3].createdByName).toBe('Membre');

    // Annulation : la file de l'objet est vidée.
    const cancelled = await http
      .delete(`/api/v1/devices/${id}/commands/queue`)
      .set(operator)
      .expect(200);
    expect(cancelled.body).toEqual({ cancelled: 1 });
    expect(net.queues.has(EUI)).toBe(false);
  });

  it('réserve l’ordre libre à l’administrateur et aux clés API', async () => {
    const id = await lorawanDevice();
    await http
      .post(`/api/v1/devices/${id}/commands`)
      .set(operator)
      .send({ fPort: 20, payloadHex: 'ff00' })
      .expect(403);
    const free = await http
      .post(`/api/v1/devices/${id}/commands`)
      .set(admin)
      .send({ fPort: 20, payloadHex: '0xFF 00', ttlMinutes: 30 })
      .expect(201);
    expect(free.body).toMatchObject({
      label: 'Ordre libre',
      payloadHex: 'ff00',
      confirmed: false,
      viaApiKey: false,
    });
    const viaKey = await http
      .post(`/api/v1/devices/${id}/commands`)
      .set(key)
      .send({ fPort: 20, payloadHex: '00' })
      .expect(201);
    expect(viaKey.body.viaApiKey).toBe(true);
    await http
      .post(`/api/v1/devices/${id}/commands`)
      .set(admin)
      .send({ fPort: 20, payloadHex: 'abc' })
      .expect(400);
    await http
      .post(`/api/v1/devices/${id}/commands`)
      .set(admin)
      .send({ payloadHex: '00' })
      .expect(400);
  });

  it('garde l’échec d’envoi dans l’historique et limite la file', async () => {
    const id = await lorawanDevice();
    net.down = true;
    const failed = await http
      .post(`/api/v1/devices/${id}/commands`)
      .set(admin)
      .send({ fPort: 20, payloadHex: '00' })
      .expect(502);
    expect(failed.body.message).toMatch(/injoignable/);
    net.down = false;
    const history = await http
      .get(`/api/v1/devices/${id}/commands`)
      .set(viewer)
      .expect(200);
    expect(history.body[0]).toMatchObject({ status: 'FAILED' });

    for (let i = 0; i < 20; i++)
      await http
        .post(`/api/v1/devices/${id}/commands`)
        .set(admin)
        .send({ fPort: 20, payloadHex: '00' })
        .expect(201);
    const full = await http
      .post(`/api/v1/devices/${id}/commands`)
      .set(admin)
      .send({ fPort: 20, payloadHex: '00' })
      .expect(409);
    expect(full.body.message).toMatch(/file pleine/);
  });

  it('sert les ordres d’un objet en envoi direct et reçoit son accusé', async () => {
    const { pump, rate } = await templates();
    const id = await directDevice();
    const sent = await http
      .post(`/api/v1/devices/${id}/commands`)
      .set(key)
      .send({ templateId: pump })
      .expect(201);
    // En direct, l'objet accuse toujours réception.
    expect(sent.body).toMatchObject({ transport: 'direct', confirmed: true });

    await http
      .get(`/api/v1/devices/${id}/commands/pending`)
      .set(admin)
      .expect(403);
    const pending = await http
      .get(`/api/v1/devices/${id}/commands/pending`)
      .set(key)
      .expect(200);
    expect(pending.body).toEqual([
      expect.objectContaining({
        id: sent.body.id,
        name: 'Démarrer la pompe',
        fPort: 10,
        payloadHex: '01',
      }),
    ]);
    // Servi à nouveau tant qu'il n'est pas acquitté.
    const again = await http
      .get(`/api/v1/devices/${id}/commands/pending`)
      .set(key)
      .expect(200);
    expect(again.body).toHaveLength(1);

    const acked = await http
      .post(`/api/v1/devices/${id}/commands/${sent.body.id}/ack`)
      .set(key)
      .send({ ok: true })
      .expect(200);
    expect(acked.body.status).toBe('DELIVERED');
    await http
      .post(`/api/v1/devices/${id}/commands/${sent.body.id}/ack`)
      .set(key)
      .send({})
      .expect(404);
    const empty = await http
      .get(`/api/v1/devices/${id}/commands/pending`)
      .set(key)
      .expect(200);
    expect(empty.body).toEqual([]);

    // Refus par l'objet, puis échéance dépassée.
    const refused = await http
      .post(`/api/v1/devices/${id}/commands`)
      .set(operator)
      .send({ templateId: rate, value: 10 })
      .expect(201);
    await http
      .post(`/api/v1/devices/${id}/commands/${refused.body.id}/ack`)
      .set(key)
      .send({ ok: false, error: 'pompe en défaut' })
      .expect(200)
      .expect((r) =>
        expect(r.body).toMatchObject({
          status: 'FAILED',
          error: 'pompe en défaut',
        }),
      );
    const late = await http
      .post(`/api/v1/devices/${id}/commands`)
      .set(operator)
      .send({ templateId: pump })
      .expect(201);
    await prisma.deviceCommand.update({
      where: { id: late.body.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const history = await http
      .get(`/api/v1/devices/${id}/commands`)
      .set(viewer)
      .expect(200);
    expect(history.body[0]).toMatchObject({
      id: late.body.id,
      status: 'EXPIRED',
    });
  });

  it('refuse les ordres pour un objet d’un serveur réseau tiers', async () => {
    const id = await directDevice('lns');
    const res = await http
      .post(`/api/v1/devices/${id}/commands`)
      .set(admin)
      .send({ fPort: 1, payloadHex: '00' })
      .expect(409);
    expect(res.body.message).toMatch(/serveur réseau tiers/);
  });
});
