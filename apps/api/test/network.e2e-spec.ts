import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { EmailSender, SmsSender } from './../src/alerts/senders.js';
import { AppModule } from './../src/app.module.js';
import { hashPassword } from './../src/auth/password.js';
import { configureApp } from './../src/configure-app.js';
import {
  GatewaySource,
  type GatewayInput,
  type SourceGateway,
  type TrafficPoint,
} from './../src/network/gateway-source.js';
import { NetworkService } from './../src/network/network.service.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

/** Serveur réseau simulé : la liste des passerelles est modifiable par le test. */
class FakeSource extends GatewaySource {
  enabled = true;
  gateways: SourceGateway[] = [];
  failing = false;
  list() {
    return this.failing
      ? Promise.reject(new Error('ChirpStack injoignable'))
      : Promise.resolve(this.gateways.map((g) => ({ ...g })));
  }
  created: GatewayInput[] = [];
  create(g: GatewayInput) {
    if (this.failing) return Promise.reject(new Error('EUI refusé'));
    this.created.push(g);
    this.gateways.push({
      id: g.id,
      name: g.name,
      description: g.description ?? null,
      latitude: g.latitude ?? null,
      longitude: g.longitude ?? null,
      lastSeenAt: null,
    });
    return Promise.resolve();
  }
  update(g: GatewayInput) {
    const cur = this.gateways.find((x) => x.id === g.id);
    if (!cur) return Promise.reject(new Error('passerelle inconnue'));
    Object.assign(cur, {
      name: g.name,
      description: g.description ?? null,
      latitude: g.latitude ?? null,
      longitude: g.longitude ?? null,
    });
    return Promise.resolve();
  }
  remove(id: string) {
    const n = this.gateways.length;
    this.gateways = this.gateways.filter((g) => g.id !== id);
    return Promise.resolve(this.gateways.length < n);
  }
  traffic(): Promise<TrafficPoint[]> {
    return Promise.resolve([
      { time: new Date('2026-12-07T10:00:00Z'), rx: 120, tx: 4 },
    ]);
  }
}

const PASSWORD = 'mot-de-passe-admin-123';
const GW1 = '0016c001f1500001';
const GW2 = '0016c001f1500002';

describe('Supervision réseau (e2e)', () => {
  let app: INestApplication<App>;
  let http: ReturnType<typeof request>;
  let prisma: PrismaService;
  let network: NetworkService;
  const source = new FakeSource();
  let root: Record<string, string>;
  let sms: ReturnType<typeof vi.spyOn>;

  beforeAll(async () => {
    process.env.NETWORK_ALERT_SMS_TO = '+2290102030405';
    process.env.NETWORK_ALERT_EMAIL_TO = 'reseau@exemple.test';
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(GatewaySource)
      .useValue(source)
      .compile();
    app = moduleFixture.createNestApplication();
    configureApp(app);
    await app.init();
    http = request(app.getHttpServer());
    prisma = app.get(PrismaService);
    network = app.get(NetworkService);
    sms = vi.spyOn(app.get(SmsSender), 'send').mockResolvedValue('platform');
    vi.spyOn(app.get(EmailSender), 'send').mockResolvedValue();
  });

  beforeEach(async () => {
    await prisma.$executeRawUnsafe(
      'TRUNCATE gateways, gateway_incidents, measurements, uplinks, devices, memberships, users, tenants CASCADE',
    );
    sms.mockClear();
    source.failing = false;
    await prisma.user.create({
      data: {
        email: 'root@exemple.test',
        name: 'Root',
        isSuperAdmin: true,
        passwordHash: await hashPassword(PASSWORD),
      },
    });
    const res = await http
      .post('/api/v1/auth/login')
      .send({ email: 'root@exemple.test', password: PASSWORD })
      .expect(200);
    root = { Authorization: `Bearer ${res.body.accessToken}` };
  });

  afterAll(async () => {
    delete process.env.NETWORK_ALERT_SMS_TO;
    delete process.env.NETWORK_ALERT_EMAIL_TO;
    await app.close();
  });

  const at = (iso: string) => new Date(iso);
  const gw = (id: string, name: string, lastSeenAt: Date | null) => ({
    id,
    name,
    description: null,
    latitude: 6.36,
    longitude: 2.42,
    lastSeenAt,
  });

  it('détecte une passerelle hors ligne, prévient, puis clôt l’incident à son retour', async () => {
    source.gateways = [
      gw(GW1, 'Cotonou Ganhi', at('2026-12-07T10:00:00Z')),
      gw(GW2, 'Porto-Novo', null),
    ];
    // Première synchronisation : tout est en ligne ou jamais vu.
    expect(await network.sync(at('2026-12-07T10:01:00Z'))).toEqual({
      gateways: 2,
      wentOffline: 0,
      backOnline: 0,
    });
    let list = (
      await http.get('/api/v1/network/gateways').set(root).expect(200)
    ).body;
    expect(list.summary).toMatchObject({
      total: 2,
      online: 1,
      neverSeen: 1,
      offline: 0,
      openIncidents: 0,
    });

    // Plus de nouvelles depuis 10:00 : hors ligne au-delà de 3 min.
    expect((await network.sync(at('2026-12-07T10:03:00Z'))).wentOffline).toBe(
      0,
    );
    expect((await network.sync(at('2026-12-07T10:03:30Z'))).wentOffline).toBe(
      1,
    );
    expect((await network.sync(at('2026-12-07T10:04:30Z'))).wentOffline).toBe(
      0,
    );
    await vi.waitFor(() => expect(sms).toHaveBeenCalledTimes(1));
    expect(sms.mock.calls[0]).toEqual([
      '+2290102030405',
      '[SinusIoT] Réseau : passerelle Cotonou Ganhi (0016c001f1500001) hors ligne, dernier signe à 11:00.',
    ]);
    list = (await http.get('/api/v1/network/gateways').set(root)).body;
    expect(list.summary).toMatchObject({ offline: 1, openIncidents: 1 });
    const open = (
      await http.get('/api/v1/network/incidents?status=open').set(root)
    ).body;
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({
      gatewayId: GW1,
      startedAt: '2026-12-07T10:00:00.000Z',
      endedAt: null,
      gateway: { name: 'Cotonou Ganhi', state: 'OFFLINE' },
    });

    // La passerelle revient.
    source.gateways[0].lastSeenAt = at('2026-12-07T10:20:00Z');
    expect((await network.sync(at('2026-12-07T10:20:10Z'))).backOnline).toBe(1);
    await vi.waitFor(() => expect(sms).toHaveBeenCalledTimes(2));
    expect(sms.mock.calls[1][1]).toBe(
      '[SinusIoT] Réseau : passerelle Cotonou Ganhi (0016c001f1500001) de nouveau en ligne après 20 min.',
    );
    const detail = (
      await http.get(`/api/v1/network/gateways/${GW1.toUpperCase()}`).set(root)
    ).body;
    expect(detail.state).toBe('ONLINE');
    expect(detail.incidents).toHaveLength(1);
    expect(detail.incidents[0].endedAt).toBe('2026-12-07T10:20:10.000Z');

    // Passerelle retirée du serveur réseau.
    source.gateways = [source.gateways[0]];
    await network.sync(at('2026-12-07T10:21:00Z'));
    await http.get(`/api/v1/network/gateways/${GW2}`).set(root).expect(404);
  });

  it("garde l'état connu quand le serveur réseau ne répond pas", async () => {
    source.gateways = [gw(GW1, 'Cotonou Ganhi', at('2026-12-07T10:00:00Z'))];
    await network.sync(at('2026-12-07T10:01:00Z'));
    source.failing = true;
    expect(await network.sync(at('2026-12-07T11:00:00Z'))).toMatchObject({
      skipped: 'error',
    });
    const list = (await http.get('/api/v1/network/gateways').set(root)).body;
    expect(list.gateways[0].state).toBe('ONLINE');
    expect(list.supervision).toMatchObject({
      enabled: true,
      lastError: 'ChirpStack injoignable',
    });
  });

  it('calcule le trafic et la qualité radio à partir des trames reçues', async () => {
    source.gateways = [
      gw(GW1, 'Cotonou Ganhi', new Date()),
      gw(GW2, 'Porto-Novo', new Date()),
    ];
    await network.sync();
    const tenant = await prisma.tenant.create({
      data: { slug: 'alpha', name: 'Alpha' },
    });
    const near = await prisma.device.create({
      data: {
        tenantId: tenant.id,
        name: 'Proche',
        source: 'chirpstack',
        externalId: 'a1',
      },
    });
    const far = await prisma.device.create({
      data: {
        tenantId: tenant.id,
        name: 'Lointain',
        source: 'chirpstack',
        externalId: 'a2',
      },
    });
    const now = Date.now();
    const uplink = (
      i: number,
      deviceId: string,
      sf: number,
      gateways: Array<{ gatewayId: string; rssi: number; snr: number }>,
    ) => ({
      time: new Date(now - i * 60_000),
      messageId: `m${deviceId}${i}`,
      deviceId,
      receivedAt: new Date(now - i * 60_000),
      protocol: 'lorawan',
      transport: {
        protocol: 'lorawan',
        devEui: 'x',
        spreadingFactor: sf,
        gateways,
      },
    });
    await prisma.uplink.createMany({
      data: [
        ...[1, 2, 3].map((i) =>
          uplink(i, near.id, 7, [
            { gatewayId: GW1.toUpperCase(), rssi: -80, snr: 9 },
            { gatewayId: GW2, rssi: -115, snr: -6 },
          ]),
        ),
        uplink(4, far.id, 12, [{ gatewayId: GW1, rssi: -118, snr: -12 }]),
        // Hors période des 24 h.
        uplink(60 * 30, far.id, 12, [{ gatewayId: GW1, rssi: -120, snr: -15 }]),
      ],
    });

    const list = (await http.get('/api/v1/network/gateways').set(root)).body;
    expect(list.summary.frames24h).toBe(7);
    const g1 = list.gateways.find((g: { id: string }) => g.id === GW1);
    expect(g1.last24h).toEqual({
      frames: 4,
      devices: 2,
      rssi: -89.5,
      snr: 3.8,
    });

    const radio = (
      await http
        .get(`/api/v1/network/gateways/${GW1}/radio`)
        .set(root)
        .expect(200)
    ).body;
    expect(radio.frames).toBe(4);
    expect(radio.spreadingFactors).toEqual([
      { spreadingFactor: 7, frames: 3 },
      { spreadingFactor: 12, frames: 1 },
    ]);
    // Les objets les moins bien reçus d'abord.
    expect(radio.devices.map((d: { name: string }) => d.name)).toEqual([
      'Lointain',
      'Proche',
    ]);
    const week = (
      await http
        .get(`/api/v1/network/gateways/${GW1}/radio?period=7d`)
        .set(root)
    ).body;
    expect(week.frames).toBe(5);
    await http
      .get(`/api/v1/network/gateways/${GW1}/radio?period=1an`)
      .set(root)
      .expect(400);

    const traffic = (
      await http.get(`/api/v1/network/gateways/${GW1}/traffic`).set(root)
    ).body;
    expect(traffic).toMatchObject({
      source: 'network-server',
      bucket: 'hour',
      points: [{ rx: 120, tx: 4 }],
    });
    source.enabled = false;
    try {
      const local = (
        await http.get(`/api/v1/network/gateways/${GW1}/traffic`).set(root)
      ).body;
      expect(local.source).toBe('sinusiot');
      expect(
        local.points.reduce((n: number, p: { rx: number }) => n + p.rx, 0),
      ).toBe(4);
    } finally {
      source.enabled = true;
    }
  });

  it('réserve la supervision aux opérateurs de la plateforme', async () => {
    const tenant = await prisma.tenant.create({
      data: { slug: 'alpha', name: 'Alpha' },
    });
    await prisma.user.create({
      data: {
        email: 'admin@alpha.test',
        name: 'Admin',
        passwordHash: await hashPassword(PASSWORD),
        memberships: { create: { tenantId: tenant.id, role: 'ADMIN' } },
      },
    });
    const res = await http
      .post('/api/v1/auth/login')
      .send({ email: 'admin@alpha.test', password: PASSWORD });
    const admin = { Authorization: `Bearer ${res.body.accessToken}` };
    await http.get('/api/v1/network/gateways').set(admin).expect(403);
    await http.post('/api/v1/network/sync').set(admin).expect(403);
    await http
      .post('/api/v1/network/gateways')
      .set(admin)
      .send({ id: GW1, name: 'Toit' })
      .expect(403);
    await http.delete(`/api/v1/network/gateways/${GW1}`).set(admin).expect(403);
    await http.get('/api/v1/network/gateways').expect(401);
  });

  it('crée, modifie et supprime une passerelle dans le serveur réseau', async () => {
    source.gateways = [];
    source.created = [];
    await http
      .post('/api/v1/network/gateways')
      .set(root)
      .send({ id: 'pas-un-eui', name: 'Toit' })
      .expect(400);
    const created = await http
      .post('/api/v1/network/gateways')
      .set(root)
      .send({
        id: GW1.toUpperCase(),
        name: 'Toit de la mairie',
        latitude: 6.3654,
        longitude: 2.4183,
        altitude: 25,
      })
      .expect(201);
    expect(created.body).toMatchObject({
      id: GW1,
      name: 'Toit de la mairie',
      state: 'NEVER_SEEN',
      latitude: 6.3654,
    });
    expect(source.created[0]).toMatchObject({ id: GW1, altitude: 25 });
    await http
      .post('/api/v1/network/gateways')
      .set(root)
      .send({ id: GW1, name: 'Doublon' })
      .expect(409);

    const updated = await http
      .patch(`/api/v1/network/gateways/${GW1}`)
      .set(root)
      .send({ name: 'Mairie, toit nord', description: 'Antenne 6 dBi' })
      .expect(200);
    expect(updated.body).toMatchObject({
      name: 'Mairie, toit nord',
      description: 'Antenne 6 dBi',
      latitude: 6.3654,
    });

    // Le serveur réseau refuse : 502, rien n'est créé.
    source.failing = true;
    const refused = await http
      .post('/api/v1/network/gateways')
      .set(root)
      .send({ id: GW2, name: 'Marché' })
      .expect(502);
    expect(refused.body.message).toMatch(/EUI refusé/);
    source.failing = false;
    expect(await prisma.gateway.count()).toBe(1);

    await http.delete(`/api/v1/network/gateways/${GW1}`).set(root).expect(204);
    expect(source.gateways).toHaveLength(0);
    await http.get(`/api/v1/network/gateways/${GW1}`).set(root).expect(404);
    await http.delete(`/api/v1/network/gateways/${GW1}`).set(root).expect(404);
  });
});
