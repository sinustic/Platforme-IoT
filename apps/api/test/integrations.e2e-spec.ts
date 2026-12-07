import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { hashPassword } from './../src/auth/password.js';
import { configureApp } from './../src/configure-app.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { verify } from './../src/webhooks/signature.js';
import { WebhooksService } from './../src/webhooks/webhooks.service.js';

const PASSWORD = 'mot-de-passe-admin-123';

interface Received {
  headers: IncomingMessage['headers'];
  body: string;
}

describe('API publique et intégrations (e2e)', () => {
  let app: INestApplication<App>;
  let http: ReturnType<typeof request>;
  let prisma: PrismaService;
  let webhooks: WebhooksService;
  let root: Record<string, string>;
  // Récepteur de webhooks : répond le code choisi par le test.
  let receiver: Server;
  let receiverUrl: string;
  let received: Received[] = [];
  let replyWith = 200;

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    configureApp(app);
    await app.init();
    http = request(app.getHttpServer());
    prisma = app.get(PrismaService);
    webhooks = app.get(WebhooksService);
    receiver = createServer((req, res) => {
      let body = '';
      req.on('data', (c: Buffer) => (body += c.toString()));
      req.on('end', () => {
        received.push({ headers: req.headers, body });
        res.writeHead(replyWith).end();
      });
    });
    await new Promise<void>((r) => receiver.listen(0, '127.0.0.1', r));
    receiverUrl = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}/hook`;
  });

  beforeEach(async () => {
    await webhooks.idle();
    await prisma.$executeRawUnsafe(
      'TRUNCATE webhook_deliveries, webhooks, alerts, alert_rules, measurements, uplinks, devices, api_keys, memberships, users, tenants CASCADE',
    );
    received = [];
    replyWith = 200;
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
    await webhooks.idle();
    await app.close();
    receiver.close();
  });

  async function login(email: string, password: string) {
    const res = await http
      .post('/api/v1/auth/login')
      .send({ email, password })
      .expect(200);
    return { Authorization: `Bearer ${res.body.accessToken}` };
  }

  async function setup() {
    const tenant = (
      await http
        .post('/api/v1/tenants')
        .set(root)
        .send({ slug: 'alpha', name: 'Mairie d’Alpha' })
        .expect(201)
    ).body.id as string;
    const deviceId = (
      await http
        .post(`/api/v1/tenants/${tenant}/devices`)
        .set(root)
        .send({
          name: 'Frigo, marché',
          source: 'direct',
          externalId: 'frigo-1',
        })
        .expect(201)
    ).body.id as string;
    const key = (
      await http
        .post(`/api/v1/tenants/${tenant}/api-keys`)
        .set(root)
        .send({ name: 'app' })
        .expect(201)
    ).body.key as string;
    return { tenant, deviceId, key: { 'X-API-Key': key } };
  }

  async function member(tenantId: string, email: string, role: string) {
    await http
      .post(`/api/v1/tenants/${tenantId}/members`)
      .set(root)
      .send({ email, role, name: 'Membre', password: 'mot-de-passe-123' })
      .expect(201);
    return login(email, 'mot-de-passe-123');
  }

  const send = (key: Record<string, string>, at: string, m: object) =>
    http
      .post('/api/v1/ingest/direct')
      .set(key)
      .send({ deviceId: 'frigo-1', timestamp: at, measurements: m })
      .expect(202);

  describe('export CSV', () => {
    it('exporte les mesures d’un objet et d’un locataire, dans les deux dialectes', async () => {
      const { tenant, deviceId, key } = await setup();
      await send(key, '2026-12-01T08:00:00Z', {
        temperature: 4.5,
        door_open: false,
      });
      await send(key, '2026-12-01T09:00:00Z', {
        temperature: 5.25,
        note: '=1+1',
      });

      const res = await http
        .get(
          `/api/v1/devices/${deviceId}/measurements/export.csv?from=2026-12-01T00:00:00Z&to=2026-12-02T00:00:00Z`,
        )
        .set(key)
        .expect(200);
      expect(res.headers['content-type']).toMatch(/text\/csv/);
      expect(res.headers['content-disposition']).toBe(
        'attachment; filename="frigo-marche_2026-12-01_2026-12-02.csv"',
      );
      expect(res.text.split('\r\n')).toEqual([
        'time,device_id,device_name,external_id,name,value',
        `2026-12-01T08:00:00.000Z,${deviceId},"Frigo, marché",frigo-1,door_open,false`,
        `2026-12-01T08:00:00.000Z,${deviceId},"Frigo, marché",frigo-1,temperature,4.5`,
        `2026-12-01T09:00:00.000Z,${deviceId},"Frigo, marché",frigo-1,note,'=1+1`,
        `2026-12-01T09:00:00.000Z,${deviceId},"Frigo, marché",frigo-1,temperature,5.25`,
        '',
      ]);

      const fr = await http
        .get(
          `/api/v1/tenants/${tenant}/measurements/export.csv?from=2026-12-01T00:00:00Z&to=2026-12-02T00:00:00Z&name=temperature&sep=semicolon`,
        )
        .set(root)
        .expect(200);
      expect(fr.text.startsWith('﻿time;device_id')).toBe(true);
      expect(fr.text).toContain(';Frigo, marché;frigo-1;temperature;5,25\r\n');
      expect(fr.text.trim().split('\r\n')).toHaveLength(3);
    });

    it('limite la période et isole les locataires', async () => {
      const { deviceId, key } = await setup();
      await http
        .get(
          `/api/v1/devices/${deviceId}/measurements/export.csv?from=2025-01-01T00:00:00Z&to=2026-12-01T00:00:00Z`,
        )
        .set(key)
        .expect(400);
      const other = (
        await http
          .post('/api/v1/tenants')
          .set(root)
          .send({ slug: 'beta', name: 'Beta' })
          .expect(201)
      ).body.id as string;
      const outsider = await member(other, 'b@exemple.test', 'ADMIN');
      await http
        .get(`/api/v1/devices/${deviceId}/measurements/export.csv`)
        .set(outsider)
        .expect(404);
    });

    it('pagine les gros exports sans perdre de ligne', async () => {
      const { deviceId } = await setup();
      const start = Date.parse('2026-11-01T00:00:00Z');
      await prisma.measurement.createMany({
        data: Array.from({ length: 12_001 }, (_, i) => ({
          time: new Date(start + i * 60_000),
          deviceId,
          name: 'temperature',
          valueNum: i,
        })),
      });
      const res = await http
        .get(
          `/api/v1/devices/${deviceId}/measurements/export.csv?from=2026-11-01T00:00:00Z&to=2026-12-01T00:00:00Z`,
        )
        .set(root)
        .expect(200);
      const lines = res.text.trim().split('\r\n');
      expect(lines).toHaveLength(12_002);
      expect(lines[12_001].endsWith(',12000')).toBe(true);
    });
  });

  describe('webhooks', () => {
    async function until(ok: () => boolean) {
      for (let i = 0; i < 100 && !ok(); i++) {
        webhooks.kick();
        await webhooks.idle();
        await new Promise((r) => setTimeout(r, 20));
      }
      expect(ok()).toBe(true);
    }

    it('envoie les mesures et les alertes, signées, au site du client', async () => {
      const { tenant, key } = await setup();
      const admin = await member(tenant, 'admin@exemple.test', 'ADMIN');
      const created = await http
        .post(`/api/v1/tenants/${tenant}/webhooks`)
        .set(admin)
        .send({
          name: 'Site client',
          url: receiverUrl,
          events: ['measurement', 'alert'],
        })
        .expect(201);
      const secret = created.body.secret as string;
      expect(secret).toMatch(/^whsec_/);
      const list = await http
        .get(`/api/v1/tenants/${tenant}/webhooks`)
        .set(admin);
      expect(list.body[0].secret).toBeUndefined();

      await http
        .post(`/api/v1/tenants/${tenant}/alert-rules`)
        .set(admin)
        .send({
          name: 'Chaîne du froid',
          kind: 'THRESHOLD',
          severity: 'CRITICAL',
          measurement: 'temperature',
          operator: 'gt',
          threshold: 8,
        })
        .expect(201);

      const before = Date.now();
      await send(key, new Date().toISOString(), { temperature: 9.5 });
      await until(() => received.length === 2);
      expect(Date.now() - before).toBeLessThan(10_000);

      const byEvent = Object.fromEntries(
        received.map((r) => [r.headers['x-sinusiot-event'], r]),
      );
      const m = byEvent['measurement.received'];
      const ts = Number(m.headers['x-sinusiot-timestamp']);
      expect(
        verify(secret, ts, m.body, String(m.headers['x-sinusiot-signature'])),
      ).toBe(true);
      const payload = JSON.parse(m.body);
      expect(payload).toMatchObject({
        event: 'measurement.received',
        tenantId: tenant,
        data: {
          device: {
            name: 'Frigo, marché',
            externalId: 'frigo-1',
            source: 'direct',
          },
          measurements: { temperature: 9.5 },
        },
      });
      expect(payload.id).toBe(m.headers['x-sinusiot-delivery']);
      expect(JSON.parse(byEvent['alert.opened'].body).data).toMatchObject({
        alert: { severity: 'CRITICAL', value: 9.5 },
        rule: { name: 'Chaîne du froid', kind: 'THRESHOLD' },
      });

      const deliveries = await http
        .get(`/api/v1/webhooks/${created.body.id}/deliveries`)
        .set(admin)
        .expect(200);
      expect(deliveries.body.map((d: { status: string }) => d.status)).toEqual([
        'SUCCEEDED',
        'SUCCEEDED',
      ]);
    });

    it('retente après un échec et désactive un webhook qui échoue toujours', async () => {
      const { tenant } = await setup();
      const hook = (
        await http
          .post(`/api/v1/tenants/${tenant}/webhooks`)
          .set(root)
          .send({ name: 'Instable', url: receiverUrl, events: ['measurement'] })
          .expect(201)
      ).body;
      replyWith = 503;
      const test = await http
        .post(`/api/v1/webhooks/${hook.id}/test`)
        .set(root)
        .expect(202);
      await until(() => received.length === 1);
      await until(() => true);
      let d = await prisma.webhookDelivery.findUniqueOrThrow({
        where: { id: test.body.id },
      });
      expect(d).toMatchObject({
        status: 'PENDING',
        attempts: 1,
        lastStatusCode: 503,
      });
      expect(d.nextAttemptAt.getTime() - Date.now()).toBeGreaterThan(25_000);

      // Relance manuelle : le client répond de nouveau.
      replyWith = 204;
      await http
        .post(`/api/v1/webhooks/${hook.id}/deliveries/${d.id}/retry`)
        .set(root)
        .expect(202);
      await until(() => received.length === 2);
      await webhooks.idle();
      d = await prisma.webhookDelivery.findUniqueOrThrow({
        where: { id: d.id },
      });
      expect(d.status).toBe('SUCCEEDED');

      // Dix envois abandonnés d'affilée : désactivation.
      await prisma.webhook.update({
        where: { id: hook.id },
        data: { failureStreak: 9 },
      });
      replyWith = 500;
      await prisma.webhookDelivery.create({
        data: {
          webhookId: hook.id,
          event: 'webhook.test',
          payload: {},
          attempts: 5,
        },
      });
      await until(() => received.length === 3);
      await webhooks.idle();
      const after = await http
        .get(`/api/v1/webhooks/${hook.id}`)
        .set(root)
        .expect(200);
      expect(after.body).toMatchObject({ enabled: false, failureStreak: 10 });
      expect(after.body.disabledReason).toMatch(/10 envois abandonnés/);
    });

    it('valide les adresses et réserve la gestion aux administrateurs', async () => {
      const { tenant, key } = await setup();
      const operator = await member(tenant, 'o@exemple.test', 'OPERATOR');
      await http
        .post(`/api/v1/tenants/${tenant}/webhooks`)
        .set(operator)
        .send({ name: 'Site', url: receiverUrl, events: ['measurement'] })
        .expect(403);
      await http
        .post(`/api/v1/tenants/${tenant}/webhooks`)
        .set(key)
        .send({ name: 'Site', url: receiverUrl, events: ['measurement'] })
        .expect(403);
      for (const body of [
        { name: 'Site', url: 'ftp://exemple.bj', events: ['measurement'] },
        {
          name: 'Site',
          url: 'https://u:p@exemple.bj',
          events: ['measurement'],
        },
        { name: 'Site', url: receiverUrl, events: ['tout'] },
        { name: 'Site', url: receiverUrl, events: [] },
      ])
        await http
          .post(`/api/v1/tenants/${tenant}/webhooks`)
          .set(root)
          .send(body)
          .expect(400);
      expect(
        await http.get(`/api/v1/tenants/${tenant}/webhooks`).set(operator),
      ).toHaveProperty('status', 200);
    });
  });

  describe('données ouvertes', () => {
    it('publie un objet seulement quand un administrateur l’ouvre', async () => {
      const { tenant, deviceId, key } = await setup();
      await send(key, '2026-12-01T08:00:00Z', { temperature: 4.5 });
      await http.get(`/api/v1/open/devices/${deviceId}`).expect(404);
      expect(
        (await http.get('/api/v1/open/devices').expect(200)).body.devices,
      ).toEqual([]);

      const operator = await member(tenant, 'o@exemple.test', 'OPERATOR');
      await http
        .patch(`/api/v1/devices/${deviceId}`)
        .set(operator)
        .send({ isPublic: true })
        .expect(403);
      await http
        .patch(`/api/v1/devices/${deviceId}`)
        .set(operator)
        .send({ name: 'Frigo 1' })
        .expect(200);
      await http
        .patch(`/api/v1/devices/${deviceId}`)
        .set(root)
        .send({ isPublic: true })
        .expect(200);

      const catalog = (await http.get('/api/v1/open/devices').expect(200)).body;
      expect(catalog.license.name).toBe('CC BY 4.0');
      expect(catalog.devices).toEqual([
        expect.objectContaining({
          id: deviceId,
          name: 'Frigo 1',
          producer: 'Mairie d’Alpha',
        }),
      ]);
      expect(catalog.devices[0].externalId).toBeUndefined();
      const one = (
        await http.get(`/api/v1/open/devices/${deviceId}`).expect(200)
      ).body;
      expect(one.latest).toEqual([
        expect.objectContaining({ name: 'temperature', value: 4.5 }),
      ]);
      const csv = await http
        .get(
          `/api/v1/open/devices/${deviceId}/export.csv?from=2026-12-01T00:00:00Z&to=2026-12-02T00:00:00Z`,
        )
        .expect(200);
      expect(csv.headers['access-control-allow-origin']).toBe('*');
      expect(csv.text).toContain(',temperature,4.5\r\n');
      await http
        .get(
          `/api/v1/open/devices/${deviceId}/series?name=temperature&from=2026-12-01T00:00:00Z&to=2026-12-02T00:00:00Z`,
        )
        .expect(200);
    });
  });

  it('sert la documentation OpenAPI en français', async () => {
    // La documentation est montée par main.ts ; ici on vérifie qu'elle se génère.
    const { DocumentBuilder, SwaggerModule } = await import('@nestjs/swagger');
    const doc = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('API SinusIoT').build(),
    );
    expect(Object.keys(doc.paths)).toEqual(
      expect.arrayContaining([
        '/api/v1/devices/{deviceId}/measurements/export.csv',
        '/api/v1/tenants/{tenantId}/webhooks',
        '/api/v1/open/devices',
      ]),
    );
  });
});
