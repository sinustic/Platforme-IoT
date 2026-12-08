import { readFileSync } from 'node:fs';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AlertsService } from './../src/alerts/alerts.service.js';
import { AppModule } from './../src/app.module.js';
import { hashPassword } from './../src/auth/password.js';
import { configureApp } from './../src/configure-app.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

const chirpstackUp = JSON.parse(
  readFileSync(
    new URL(
      '../../../packages/message-model/test/fixtures/chirpstack-up.json',
      import.meta.url,
    ),
    'utf8',
  ),
);
const CHIRPSTACK = {
  Authorization: `Bearer ${process.env.INGEST_CHIRPSTACK_TOKEN}`,
};
const ADMIN_PASSWORD = 'mot-de-passe-admin-123';

describe('API SinusIoT (e2e)', () => {
  let app: INestApplication<App>;
  let http: ReturnType<typeof request>;
  let prisma: PrismaService;
  /** En-têtes du super-administrateur de la plateforme. */
  let root: Record<string, string>;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    configureApp(app);
    await app.init();
    http = request(app.getHttpServer());
    prisma = app.get(PrismaService);
  });

  beforeEach(async () => {
    await prisma.$executeRawUnsafe(
      'TRUNCATE measurements, uplinks, unknown_devices, devices, device_profiles, projects, api_keys, mqtt_credentials, memberships, users, tenants CASCADE',
    );
    await prisma.user.create({
      data: {
        email: 'root@exemple.test',
        name: 'Root',
        isSuperAdmin: true,
        passwordHash: await hashPassword(ADMIN_PASSWORD),
      },
    });
    root = await login('root@exemple.test', ADMIN_PASSWORD);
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

  async function tenant(slug: string) {
    const res = await http
      .post('/api/v1/tenants')
      .set(root)
      .send({ slug, name: slug })
      .expect(201);
    return res.body.id as string;
  }

  async function device(tenantId: string, source: string, externalId: string) {
    const res = await http
      .post(`/api/v1/tenants/${tenantId}/devices`)
      .set(root)
      .send({ name: externalId, source, externalId })
      .expect(201);
    return res.body.id as string;
  }

  async function member(tenantId: string, email: string, role: string) {
    await http
      .post(`/api/v1/tenants/${tenantId}/members`)
      .set(root)
      .send({ email, role, name: 'Membre', password: 'mot-de-passe-123' })
      .expect(201);
    return login(email, 'mot-de-passe-123');
  }

  async function apiKey(tenantId: string) {
    const res = await http
      .post(`/api/v1/tenants/${tenantId}/api-keys`)
      .set(root)
      .send({ name: 'passerelle' })
      .expect(201);
    expect(res.body.key).toMatch(/^siot_/);
    return { 'X-API-Key': res.body.key as string, id: res.body.id as string };
  }

  describe('santé et connexion', () => {
    it('GET /api/v1/health reste public', () => {
      return http.get('/api/v1/health').expect(200).expect({
        status: 'ok',
        service: 'sinusiot-api',
        version: '0.6.0',
        database: 'up',
      });
    });

    it('exige une authentification sur les autres routes', async () => {
      await http.get('/api/v1/tenants').expect(401);
      await http
        .get('/api/v1/tenants')
        .set({ Authorization: 'Bearer faux' })
        .expect(401);
      await http
        .get('/api/v1/tenants')
        .set({ 'X-API-Key': 'siot_faux' })
        .expect(401);
    });

    it('refuse un mauvais mot de passe et décrit le compte connecté', async () => {
      await http
        .post('/api/v1/auth/login')
        .send({ email: 'root@exemple.test', password: 'pas-le-bon-mot' })
        .expect(401);
      const t = await tenant('alpha');
      const viewer = await member(t, 'lecteur@exemple.test', 'VIEWER');
      const me = await http.get('/api/v1/auth/me').set(viewer).expect(200);
      expect(me.body).toMatchObject({
        email: 'lecteur@exemple.test',
        isSuperAdmin: false,
        tenants: [{ id: t, slug: 'alpha', role: 'VIEWER' }],
      });
      expect(me.body.passwordHash).toBeUndefined();
    });
  });

  describe('isolement des locataires et rôles', () => {
    it("un membre ne voit que son locataire et rien de l'autre", async () => {
      const a = await tenant('alpha');
      const b = await tenant('beta');
      const deviceB = await device(b, 'direct', 'b-1');
      const userA = await member(a, 'a@exemple.test', 'ADMIN');

      const list = await http.get('/api/v1/tenants').set(userA).expect(200);
      expect(list.body.map((t: { id: string }) => t.id)).toEqual([a]);
      await http.get(`/api/v1/tenants/${b}`).set(userA).expect(404);
      await http.get(`/api/v1/tenants/${b}/devices`).set(userA).expect(404);
      await http.get(`/api/v1/devices/${deviceB}`).set(userA).expect(404);
      await http
        .get(`/api/v1/devices/${deviceB}/measurements/latest`)
        .set(userA)
        .expect(404);
      await http
        .patch(`/api/v1/devices/${deviceB}`)
        .set(userA)
        .send({ enabled: false })
        .expect(404);
      await http
        .post('/api/v1/tenants')
        .set(userA)
        .send({ slug: 'gamma', name: 'Gamma' })
        .expect(403);
      await http.get('/api/v1/unknown-devices').set(userA).expect(403);
    });

    it('applique les rôles VIEWER < OPERATOR < ADMIN', async () => {
      const t = await tenant('alpha');
      const d = await device(t, 'direct', 'capteur-1');
      const viewer = await member(t, 'v@exemple.test', 'VIEWER');
      const operator = await member(t, 'o@exemple.test', 'OPERATOR');

      await http.get(`/api/v1/tenants/${t}/devices`).set(viewer).expect(200);
      await http
        .post(`/api/v1/tenants/${t}/devices`)
        .set(viewer)
        .send({ name: 'x', source: 'direct', externalId: 'x' })
        .expect(403);
      await http
        .post(`/api/v1/tenants/${t}/devices`)
        .set(operator)
        .send({ name: 'y', source: 'direct', externalId: 'y' })
        .expect(201);
      await http
        .patch(`/api/v1/devices/${d}`)
        .set(operator)
        .send({ name: 'Renommé' })
        .expect(200);
      await http.delete(`/api/v1/devices/${d}`).set(operator).expect(403);
      await http.get(`/api/v1/tenants/${t}/members`).set(operator).expect(403);
      await http.delete(`/api/v1/devices/${d}`).set(root).expect(204);
    });

    it('un administrateur de locataire gère membres et clés, pas plus', async () => {
      const t = await tenant('alpha');
      const admin = await member(t, 'admin@exemple.test', 'ADMIN');
      const added = await http
        .post(`/api/v1/tenants/${t}/members`)
        .set(admin)
        .send({
          email: 'nouveau@exemple.test',
          role: 'OPERATOR',
          name: 'Nouveau',
          password: 'mot-de-passe-456',
        })
        .expect(201);
      const members = await http
        .get(`/api/v1/tenants/${t}/members`)
        .set(admin)
        .expect(200);
      expect(
        members.body.map((m: { email: string }) => m.email).sort(),
      ).toEqual(['admin@exemple.test', 'nouveau@exemple.test']);
      await http
        .delete(`/api/v1/tenants/${t}/members/${added.body.userId}`)
        .set(admin)
        .expect(204);
      await http
        .post(`/api/v1/tenants/${t}/api-keys`)
        .set(admin)
        .send({ name: 'cle' })
        .expect(201);
    });
  });

  describe('ingestion', () => {
    it('stocke une trame ChirpStack (jeton requis) et la relit, sans doublon', async () => {
      const t = await tenant('alpha');
      const deviceId = await device(t, 'chirpstack', 'A84041000181C2E1');

      await http
        .post('/api/v1/ingest/chirpstack?event=up')
        .send(chirpstackUp)
        .expect(401);
      const first = await http
        .post('/api/v1/ingest/chirpstack?event=up')
        .set(CHIRPSTACK)
        .send(chirpstackUp)
        .expect(202);
      expect(first.body.result).toEqual({
        stored: true,
        deviceId,
        measurements: 5,
        duplicate: false,
      });
      const again = await http
        .post('/api/v1/ingest/chirpstack?event=up')
        .set(CHIRPSTACK)
        .send(chirpstackUp)
        .expect(202);
      expect(again.body.result.duplicate).toBe(true);

      const viewer = await member(t, 'v@exemple.test', 'VIEWER');
      const rows = await http
        .get(`/api/v1/devices/${deviceId}/measurements?name=temperature`)
        .set(viewer)
        .expect(200);
      expect(rows.body).toEqual([
        { time: '2027-01-15T08:00:00.123Z', name: 'temperature', value: 4.6 },
      ]);
      const latest = await http
        .get(`/api/v1/devices/${deviceId}/measurements/latest`)
        .set(viewer)
        .expect(200);
      expect(latest.body.map((r: { name: string }) => r.name).sort()).toEqual([
        'battery.low',
        'battery.voltage',
        'door_open',
        'humidity',
        'temperature',
      ]);
      const dev = await http
        .get(`/api/v1/devices/${deviceId}`)
        .set(viewer)
        .expect(200);
      expect(dev.body.lastSeenAt).toBe('2027-01-15T08:00:00.123Z');

      // Série agrégée pour les courbes.
      const series = await http
        .get(
          `/api/v1/devices/${deviceId}/measurements/series?name=temperature&from=2027-01-15T00:00:00Z&to=2027-01-16T00:00:00Z`,
        )
        .set(viewer)
        .expect(200);
      expect(series.body.bucketSeconds).toBe(288);
      expect(series.body.points).toEqual([
        {
          time: '2027-01-15T08:00:00.000Z',
          avg: 4.6,
          min: 4.6,
          max: 4.6,
          count: 1,
        },
      ]);
      await http
        .get(`/api/v1/devices/${deviceId}/measurements/series?name=temperature`)
        .set(viewer)
        .expect(400);
    });

    it('garde un objet ChirpStack inconnu dans la liste à provisionner', async () => {
      const unknownUp = {
        ...chirpstackUp,
        deviceInfo: { ...chirpstackUp.deviceInfo, devEui: 'a840410001810099' },
      };
      for (let i = 0; i < 2; i++) {
        const res = await http
          .post('/api/v1/ingest/chirpstack?event=up')
          .set(CHIRPSTACK)
          .send(unknownUp)
          .expect(202);
        expect(res.body.result).toEqual({
          stored: false,
          reason: 'unknown_device',
        });
      }
      const unknown = await http
        .get('/api/v1/unknown-devices')
        .set(root)
        .expect(200);
      expect(unknown.body).toMatchObject([
        { source: 'chirpstack', externalId: 'a840410001810099', attempts: 2 },
      ]);

      const t = await tenant('alpha');
      await device(t, 'chirpstack', 'A840410001810099');
      expect(
        (await http.get('/api/v1/unknown-devices').set(root)).body,
      ).toEqual([]);
    });

    it("l'envoi direct exige la clé API du locataire de l'objet", async () => {
      const a = await tenant('alpha');
      const b = await tenant('beta');
      await device(a, 'direct', 'pompe-a');
      await device(b, 'direct', 'pompe-b');
      const keyA = await apiKey(a);
      const body = { deviceId: 'pompe-a', measurements: { debit: 3 } };

      await http.post('/api/v1/ingest/direct').send(body).expect(401);
      await http.post('/api/v1/ingest/direct').set(root).send(body).expect(403);
      const ok = await http
        .post('/api/v1/ingest/direct')
        .set({ 'X-API-Key': keyA['X-API-Key'] })
        .send(body)
        .expect(202);
      expect(ok.body.accepted).toBe(true);

      // Objet d'un autre locataire, ou inconnu : même refus, rien n'est révélé.
      await http
        .post('/api/v1/ingest/direct')
        .set({ 'X-API-Key': keyA['X-API-Key'] })
        .send({ deviceId: 'pompe-b', measurements: { debit: 1 } })
        .expect(403);
      await http
        .post('/api/v1/ingest/direct')
        .set({ 'X-API-Key': keyA['X-API-Key'] })
        .send({ deviceId: 'inexistant', measurements: { debit: 1 } })
        .expect(403);

      // La clé lit les données de son locataire, mais ne gère rien.
      await http
        .get(`/api/v1/tenants/${a}/devices`)
        .set({ 'X-API-Key': keyA['X-API-Key'] })
        .expect(200);
      await http
        .get(`/api/v1/tenants/${b}/devices`)
        .set({ 'X-API-Key': keyA['X-API-Key'] })
        .expect(404);
      await http
        .post(`/api/v1/tenants/${a}/devices`)
        .set({ 'X-API-Key': keyA['X-API-Key'] })
        .send({ name: 'x', source: 'direct', externalId: 'x' })
        .expect(403);

      // Révoquée, elle ne passe plus.
      await http
        .delete(`/api/v1/tenants/${a}/api-keys/${keyA.id}`)
        .set(root)
        .expect(204);
      await http
        .post('/api/v1/ingest/direct')
        .set({ 'X-API-Key': keyA['X-API-Key'] })
        .send(body)
        .expect(401);
    });

    it('accepte les trames d’un serveur réseau tiers au format standard', async () => {
      const a = await tenant('alpha');
      const b = await tenant('beta');
      const d = await device(a, 'lns', 'A84041000181C2E1');
      await device(b, 'lns', 'a84041000181c2e2');
      const key = await apiKey(a);
      const frame = {
        devEui: 'A84041000181C2E1',
        time: '2026-12-08T09:00:00Z',
        fCnt: 7,
        fPort: 2,
        data: 'AQI=',
        object: { temperature: 23.5 },
        rxInfo: [{ gatewayId: '0016c001ff10a235', rssi: -91, snr: 6 }],
        txInfo: { frequency: 868100000, spreadingFactor: 9 },
      };
      await http
        .post('/api/v1/ingest/lorawan')
        .set(root)
        .send(frame)
        .expect(403);
      const ok = await http
        .post('/api/v1/ingest/lorawan')
        .set({ 'X-API-Key': key['X-API-Key'] })
        .send(frame)
        .expect(202);
      expect(ok.body).toMatchObject({
        accepted: true,
        message: { device: { source: 'lns', externalId: 'a84041000181c2e1' } },
      });
      // Même trame reçue deux fois (même instant, même compteur) : un seul enregistrement.
      const again = await http
        .post('/api/v1/ingest/lorawan')
        .set({ 'X-API-Key': key['X-API-Key'] })
        .send(frame)
        .expect(202);
      expect(again.body.result).toMatchObject({ duplicate: true });
      const latest = await http
        .get(`/api/v1/devices/${d}/measurements/latest`)
        .set(root)
        .expect(200);
      expect(latest.body).toMatchObject([{ name: 'temperature', value: 23.5 }]);

      await http
        .post('/api/v1/ingest/lorawan')
        .set({ 'X-API-Key': key['X-API-Key'] })
        .send({ ...frame, devEui: 'a84041000181c2e2' })
        .expect(403);
      await http
        .post('/api/v1/ingest/lorawan')
        .set({ 'X-API-Key': key['X-API-Key'] })
        .send({ devEui: 'a84041000181c2e1' })
        .expect(400);
    });

    it('estime la position d’un objet d’après les passerelles qui l’entendent', async () => {
      const t = await tenant('alpha');
      const d = await device(t, 'lns', 'a84041000181c2e9');
      const key = await apiKey(t);
      await prisma.gateway.deleteMany();
      await prisma.gateway.createMany({
        data: [
          {
            id: '0016c001f1500011',
            name: 'Nord',
            latitude: 6.4,
            longitude: 2.4,
          },
          {
            id: '0016c001f1500012',
            name: 'Sud',
            latitude: 6.3,
            longitude: 2.4,
          },
        ],
      });
      const viewer = await member(t, 'v@exemple.test', 'VIEWER');
      const none = await http
        .get(`/api/v1/devices/${d}/location/estimate`)
        .set(viewer)
        .expect(200);
      expect(none.body).toMatchObject({ estimate: null, gateways: [] });

      for (let i = 0; i < 3; i++)
        await http
          .post('/api/v1/ingest/lorawan')
          .set({ 'X-API-Key': key['X-API-Key'] })
          .send({
            devEui: 'a84041000181c2e9',
            fCnt: i,
            object: { t: 20 + i },
            rxInfo: [
              { gatewayId: '0016C001F1500011', rssi: -90, snr: 8 },
              { gatewayId: '0016c001f1500012', rssi: -118, snr: -9 },
              { gatewayId: 'ffffffffffffffff', rssi: -100 },
            ],
          })
          .expect(202);
      await http
        .patch(`/api/v1/devices/${d}`)
        .set(root)
        .send({ latitude: 6.39, longitude: 2.4 })
        .expect(200);

      const res = await http
        .get(`/api/v1/devices/${d}/location/estimate?period=7d`)
        .set(viewer)
        .expect(200);
      expect(res.body.estimate).toMatchObject({
        method: 'weighted-centroid',
        gateways: 2,
      });
      // Plus près de la passerelle Nord, la mieux reçue.
      expect(res.body.estimate.latitude).toBeGreaterThan(6.35);
      expect(res.body.declared).toEqual({ latitude: 6.39, longitude: 2.4 });
      expect(res.body.distanceFromDeclaredM).toBeGreaterThanOrEqual(0);
      expect(
        res.body.gateways.map(
          (g: { id: string; frames: number; located: boolean }) => [
            g.id,
            g.frames,
            g.located,
          ],
        ),
      ).toEqual([
        ['0016c001f1500011', 3, true],
        ['ffffffffffffffff', 3, false],
        ['0016c001f1500012', 3, true],
      ]);
      await http
        .get(`/api/v1/devices/${d}/location/estimate?period=1an`)
        .set(viewer)
        .expect(400);
      await prisma.gateway.deleteMany();
    });

    it("n'enregistre plus rien pour un objet désactivé", async () => {
      const t = await tenant('alpha');
      const d = await device(t, 'direct', 'pompe-1');
      const key = await apiKey(t);
      await http
        .patch(`/api/v1/devices/${d}`)
        .set(root)
        .send({ enabled: false })
        .expect(200);
      const res = await http
        .post('/api/v1/ingest/direct')
        .set({ 'X-API-Key': key['X-API-Key'] })
        .send({ deviceId: 'pompe-1', measurements: { debit: 3 } })
        .expect(202);
      expect(res.body.result).toEqual({
        stored: false,
        reason: 'device_disabled',
      });
    });

    it('répond 400 sur une charge invalide', async () => {
      const t = await tenant('alpha');
      const key = await apiKey(t);
      await http
        .post('/api/v1/ingest/direct')
        .set({ 'X-API-Key': key['X-API-Key'] })
        .send({ measurements: { t: 1 } })
        .expect(400);
    });
  });

  it("donne la vue d'ensemble des objets et accepte leur position", async () => {
    const t = await tenant('alpha');
    const d = await device(t, 'direct', 'borne-1');
    await http
      .patch(`/api/v1/devices/${d}`)
      .set(root)
      .send({ latitude: 6.3654, longitude: 2.4183 })
      .expect(200);
    await http
      .patch(`/api/v1/devices/${d}`)
      .set(root)
      .send({ latitude: 120 })
      .expect(400);
    const key = await apiKey(t);
    await http
      .post('/api/v1/ingest/direct')
      .set({ 'X-API-Key': key['X-API-Key'] })
      .send({ deviceId: 'borne-1', measurements: { niveau: 2.5, porte: true } })
      .expect(202);

    const viewer = await member(t, 'v@exemple.test', 'VIEWER');
    const res = await http
      .get(`/api/v1/tenants/${t}/devices/overview`)
      .set(viewer)
      .expect(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0]).toMatchObject({
      id: d,
      latitude: 6.3654,
      longitude: 2.4183,
      latest: { niveau: { value: 2.5 }, porte: { value: true } },
      signal: { protocol: 'http', rssi: null },
    });
    const other = await tenant('beta');
    await http
      .get(`/api/v1/tenants/${other}/devices/overview`)
      .set(viewer)
      .expect(404);
  });

  describe('alertes', () => {
    async function until<T>(
      read: () => Promise<T>,
      ok: (v: T) => boolean,
    ): Promise<T> {
      for (let i = 0; ; i++) {
        const v = await read();
        if (ok(v) || i > 50) return v;
        await new Promise((r) => setTimeout(r, 50));
      }
    }

    it('ouvre, notifie, acquitte et résout une alerte de seuil', async () => {
      const t = await tenant('alpha');
      await device(t, 'direct', 'frigo-1');
      const key = { 'X-API-Key': (await apiKey(t))['X-API-Key'] };
      const operator = await member(t, 'o@exemple.test', 'OPERATOR');
      const viewer = await member(t, 'v@exemple.test', 'VIEWER');
      const send = (temperature: number) =>
        http
          .post('/api/v1/ingest/direct')
          .set(key)
          .send({ deviceId: 'frigo-1', measurements: { temperature } })
          .expect(202);
      const rule = {
        name: 'Chaîne du froid',
        kind: 'THRESHOLD',
        severity: 'CRITICAL',
        measurement: 'temperature',
        operator: 'gt',
        threshold: 8,
        smsTo: ['+2290102030405'],
        emailTo: ['resp@exemple.test'],
      };

      await http
        .post(`/api/v1/tenants/${t}/alert-rules`)
        .set(viewer)
        .send(rule)
        .expect(403);
      await http
        .post(`/api/v1/tenants/${t}/alert-rules`)
        .set(operator)
        .send({ ...rule, smsTo: ['97000000'] })
        .expect(400);
      await http
        .post(`/api/v1/tenants/${t}/alert-rules`)
        .set(operator)
        .send(rule)
        .expect(201);

      await send(5);
      expect(
        (await http.get(`/api/v1/tenants/${t}/alerts`).set(viewer)).body,
      ).toEqual([]);

      await send(9.5);
      await send(10.2);
      const active = await http
        .get(`/api/v1/tenants/${t}/alerts`)
        .set(viewer)
        .expect(200);
      expect(active.body).toHaveLength(1);
      expect(active.body[0]).toMatchObject({
        status: 'OPEN',
        severity: 'CRITICAL',
        value: 9.5,
      });
      expect(active.body[0].message).toContain(
        'frigo-1, temperature = 9,5 (seuil > 8',
      );
      const id = active.body[0].id as string;

      const detail = await until(
        () => http.get(`/api/v1/alerts/${id}`).set(viewer),
        (r) => r.body.notifications?.length === 2,
      );
      expect(
        detail.body.notifications
          .map((n: { channel: string; ok: boolean }) => [n.channel, n.ok])
          .sort(),
      ).toEqual([
        ['EMAIL', true],
        ['SMS', true],
      ]);

      await http
        .post(`/api/v1/alerts/${id}/acknowledge`)
        .set(viewer)
        .expect(403);
      const ack = await http
        .post(`/api/v1/alerts/${id}/acknowledge`)
        .set(operator)
        .expect(200);
      expect(ack.body.status).toBe('ACKNOWLEDGED');

      await send(6.1);
      expect(
        (await http.get(`/api/v1/tenants/${t}/alerts`).set(viewer)).body,
      ).toEqual([]);
      const resolved = await http
        .get(`/api/v1/tenants/${t}/alerts?status=resolved`)
        .set(viewer)
        .expect(200);
      expect(resolved.body[0]).toMatchObject({ id, status: 'RESOLVED' });

      // Isolement : un autre locataire ne voit pas l'alerte.
      const other = await tenant('beta');
      const outsider = await member(other, 'x@exemple.test', 'ADMIN');
      await http.get(`/api/v1/alerts/${id}`).set(outsider).expect(404);
    });

    it("détecte un objet muet puis clôt l'alerte quand il émet de nouveau", async () => {
      const t = await tenant('alpha');
      const d = await device(t, 'direct', 'pompe-9');
      const key = { 'X-API-Key': (await apiKey(t))['X-API-Key'] };
      await http
        .post(`/api/v1/tenants/${t}/alert-rules`)
        .set(root)
        .send({ name: 'Objet muet', kind: 'SILENCE', silenceMinutes: 30 })
        .expect(201);
      const alerts = app.get(AlertsService);

      await prisma.device.update({
        where: { id: d },
        data: { lastSeenAt: new Date(Date.now() - 10 * 60_000) },
      });
      expect(await alerts.checkSilence()).toBe(0);

      await prisma.device.update({
        where: { id: d },
        data: { lastSeenAt: new Date(Date.now() - 45 * 60_000) },
      });
      expect(await alerts.checkSilence()).toBe(1);
      expect(await alerts.checkSilence()).toBe(0);
      const open = await http
        .get(`/api/v1/tenants/${t}/alerts`)
        .set(root)
        .expect(200);
      expect(open.body[0].message).toBe(
        "[SinusIoT] Attention : pompe-9 n'a rien envoyé depuis 30 min (Objet muet).",
      );

      await http
        .post('/api/v1/ingest/direct')
        .set(key)
        .send({ deviceId: 'pompe-9', measurements: { debit: 2 } })
        .expect(202);
      expect(
        (await http.get(`/api/v1/tenants/${t}/alerts`).set(root)).body,
      ).toEqual([]);
    });
  });

  it('valide les entrées des locataires et des objets', async () => {
    await http
      .post('/api/v1/tenants')
      .set(root)
      .send({ slug: 'Pas Bon', name: 'x' })
      .expect(400);
    const t = await tenant('demo');
    await device(t, 'chirpstack', 'a84041000181c2e2');
    await http
      .post(`/api/v1/tenants/${t}/devices`)
      .set(root)
      .send({
        name: 'Doublon',
        source: 'chirpstack',
        externalId: 'A84041000181C2E2',
      })
      .expect(409);
    await http
      .post(`/api/v1/tenants/${t}/devices`)
      .set(root)
      .send({ name: 'X', source: 'sigfox', externalId: 'abc' })
      .expect(400);
    await http
      .post('/api/v1/tenants')
      .set(root)
      .send({ slug: 'demo', name: 'Encore' })
      .expect(409);
  });
});
