import { readFileSync } from 'node:fs';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/configure-app.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

const chirpstackUp = JSON.parse(
  readFileSync(
    new URL('../../../packages/message-model/test/fixtures/chirpstack-up.json', import.meta.url),
    'utf8',
  ),
);

describe('API SinusIoT (e2e)', () => {
  let app: INestApplication<App>;
  let http: ReturnType<typeof request>;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    configureApp(app);
    await app.init();
    http = request(app.getHttpServer());
  });

  beforeEach(async () => {
    const prisma = app.get(PrismaService);
    await prisma.$executeRawUnsafe(
      'TRUNCATE measurements, uplinks, unknown_devices, devices, device_profiles, projects, tenants CASCADE',
    );
  });

  afterAll(async () => {
    await app.close();
  });

  async function tenantWithDevice(source: string, externalId: string) {
    const tenant = await http
      .post('/api/v1/tenants')
      .send({ slug: 'demo', name: 'Démo' })
      .expect(201);
    const device = await http
      .post(`/api/v1/tenants/${tenant.body.id}/devices`)
      .send({ name: 'Sonde 1', source, externalId })
      .expect(201);
    return { tenantId: tenant.body.id as string, deviceId: device.body.id as string };
  }

  it('GET /api/v1/health signale la base disponible', () => {
    return http
      .get('/api/v1/health')
      .expect(200)
      .expect({ status: 'ok', service: 'sinusiot-api', version: '0.2.0', database: 'up' });
  });

  it('stocke une trame ChirpStack et la relit, sans doublon', async () => {
    const { deviceId } = await tenantWithDevice('chirpstack', 'A84041000181C2E1');

    const first = await http
      .post('/api/v1/ingest/chirpstack?event=up')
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
      .send(chirpstackUp)
      .expect(202);
    expect(again.body.result.duplicate).toBe(true);

    const rows = await http
      .get(`/api/v1/devices/${deviceId}/measurements?name=temperature`)
      .expect(200);
    expect(rows.body).toEqual([
      { time: '2027-01-15T08:00:00.123Z', name: 'temperature', value: 4.6 },
    ]);

    const latest = await http.get(`/api/v1/devices/${deviceId}/measurements/latest`).expect(200);
    expect(latest.body.map((r: { name: string }) => r.name).sort()).toEqual([
      'battery.low',
      'battery.voltage',
      'door_open',
      'humidity',
      'temperature',
    ]);

    const device = await http.get(`/api/v1/devices/${deviceId}`).expect(200);
    expect(device.body.lastSeenAt).toBe('2027-01-15T08:00:00.123Z');
  });

  it('refuse un objet inconnu et le garde dans la liste à provisionner', async () => {
    const res = await http
      .post('/api/v1/ingest/direct')
      .send({ deviceId: 'nexus-0099', measurements: { t: 1 } })
      .expect(202);
    expect(res.body).toMatchObject({
      accepted: false,
      result: { stored: false, reason: 'unknown_device' },
    });
    await http.post('/api/v1/ingest/direct').send({ deviceId: 'nexus-0099', measurements: { t: 2 } });

    const unknown = await http.get('/api/v1/unknown-devices').expect(200);
    expect(unknown.body).toMatchObject([
      { source: 'direct', externalId: 'nexus-0099', attempts: 2 },
    ]);

    // Une fois enregistré, l'objet sort de la liste et ses envois sont stockés.
    await tenantWithDevice('direct', 'nexus-0099');
    expect((await http.get('/api/v1/unknown-devices')).body).toEqual([]);
    const ok = await http
      .post('/api/v1/ingest/direct')
      .send({ deviceId: 'nexus-0099', measurements: { water_level: 2.85 } })
      .expect(202);
    expect(ok.body.accepted).toBe(true);
  });

  it("n'enregistre plus rien pour un objet désactivé", async () => {
    const { deviceId } = await tenantWithDevice('direct', 'pompe-1');
    await http.patch(`/api/v1/devices/${deviceId}`).send({ enabled: false }).expect(200);
    const res = await http
      .post('/api/v1/ingest/direct')
      .send({ deviceId: 'pompe-1', measurements: { debit: 3 } })
      .expect(202);
    expect(res.body.result).toEqual({ stored: false, reason: 'device_disabled' });
  });

  it('valide les entrées des locataires et des objets', async () => {
    await http.post('/api/v1/tenants').send({ slug: 'Pas Bon', name: 'x' }).expect(400);
    const { tenantId } = await tenantWithDevice('chirpstack', 'a84041000181c2e2');
    await http
      .post(`/api/v1/tenants/${tenantId}/devices`)
      .send({ name: 'Doublon', source: 'chirpstack', externalId: 'A84041000181C2E2' })
      .expect(409);
    await http
      .post(`/api/v1/tenants/${tenantId}/devices`)
      .send({ name: 'X', source: 'sigfox', externalId: 'abc' })
      .expect(400);
    await http.post('/api/v1/tenants').send({ slug: 'demo', name: 'Encore' }).expect(409);
  });

  it('répond 400 sur une charge invalide', () => {
    return http.post('/api/v1/ingest/direct').send({ measurements: { t: 1 } }).expect(400);
  });
});
