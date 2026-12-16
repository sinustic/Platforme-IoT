import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import mqtt, { type MqttClient } from 'mqtt';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { hashPassword } from './../src/auth/password.js';
import { configureApp } from './../src/configure-app.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

/**
 * Ingestion MQTT de bout en bout, avec le broker de la pile Docker
 * (comptes créés par deploy/mosquitto/init.sh). Ignoré si MQTT_TEST_URL est absent.
 */
const url = process.env.MQTT_TEST_URL;
const chirpstackUp = JSON.parse(
  readFileSync(
    new URL(
      '../../../packages/message-model/test/fixtures/chirpstack-up.json',
      import.meta.url,
    ),
    'utf8',
  ),
);

async function until<T>(
  read: () => Promise<T>,
  ok: (v: T) => boolean,
  ms = 8000,
): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const value = await read();
    if (ok(value) || Date.now() > end) return value;
    await sleep(100);
  }
}

function connect(username: string, password: string): Promise<MqttClient> {
  return mqtt.connectAsync(url!, { username, password, reconnectPeriod: 0 });
}

describe.skipIf(!url)(
  'Ingestion MQTT (e2e, broker réel)',
  { timeout: 20_000 },
  () => {
    let app: INestApplication<App>;
    let http: ReturnType<typeof request>;
    let prisma: PrismaService;
    let root: Record<string, string>;
    const clients: MqttClient[] = [];

    beforeAll(async () => {
      process.env.MQTT_URL = url;
      process.env.MQTT_USERNAME = 'sinusiot-api';
      process.env.MQTT_PASSWORD = process.env.MQTT_TEST_API_PASSWORD;
      const moduleRef = await Test.createTestingModule({
        imports: [AppModule],
      }).compile();
      app = moduleRef.createNestApplication();
      configureApp(app);
      await app.init();
      http = request(app.getHttpServer());
      prisma = app.get(PrismaService);

      await prisma.$executeRawUnsafe(
        'TRUNCATE device_commands, measurements, uplinks, unknown_devices, devices, device_profiles, projects, api_keys, mqtt_credentials, memberships, users, tenants CASCADE',
      );
      await prisma.user.create({
        data: {
          email: 'root@exemple.test',
          name: 'Root',
          isSuperAdmin: true,
          passwordHash: await hashPassword('mot-de-passe-admin-123'),
        },
      });
      const login = await http
        .post('/api/v1/auth/login')
        .send({
          email: 'root@exemple.test',
          password: 'mot-de-passe-admin-123',
        })
        .expect(200);
      root = { Authorization: `Bearer ${login.body.accessToken}` };
      // Laisser l'API s'abonner.
      await sleep(500);
    });

    afterAll(async () => {
      await Promise.all(clients.map((c) => c.endAsync()));
      // Retirer du broker les comptes créés par les tests.
      const left = await prisma.mqttCredential.findMany({
        where: { revokedAt: null },
      });
      for (const c of left) {
        await http
          .delete(`/api/v1/tenants/${c.tenantId}/mqtt-credentials/${c.id}`)
          .set(root);
      }
      await app.close();
    });

    async function tenantWithDevice(
      slug: string,
      source: string,
      externalId: string,
    ) {
      const t = await http
        .post('/api/v1/tenants')
        .set(root)
        .send({ slug, name: slug })
        .expect(201);
      const d = await http
        .post(`/api/v1/tenants/${t.body.id}/devices`)
        .set(root)
        .send({ name: externalId, source, externalId })
        .expect(201);
      return { tenantId: t.body.id as string, deviceId: d.body.id as string };
    }

    const count = (deviceId: string) =>
      prisma.measurement.count({ where: { deviceId } });

    it('stocke un envoi direct publié avec le compte MQTT du locataire, et rien hors de son périmètre', async () => {
      const a = await tenantWithDevice('alpha', 'direct', 'pompe-a');
      const b = await tenantWithDevice('beta', 'direct', 'pompe-b');

      const cred = await http
        .post(`/api/v1/tenants/${a.tenantId}/mqtt-credentials`)
        .set(root)
        .send({ name: 'passerelle usine' })
        .expect(201);
      expect(cred.body).toMatchObject({
        topic: 'sinusiot/alpha/up/{deviceId}',
      });
      expect(cred.body.username).toMatch(/^alpha\./);

      const client = await connect(cred.body.username, cred.body.password);
      clients.push(client);
      await client.publishAsync(
        'sinusiot/alpha/up/pompe-a',
        '{"measurements":{"debit":3.5}}',
        {
          qos: 1,
        },
      );
      expect(
        await until(
          () => count(a.deviceId),
          (n) => n === 1,
        ),
      ).toBe(1);

      // Topic d'un autre locataire : refusé par le broker.
      await client.publishAsync(
        'sinusiot/beta/up/pompe-b',
        '{"measurements":{"debit":1}}',
        {
          qos: 1,
        },
      );
      // Objet d'un autre locataire sous son propre slug : refusé par l'API.
      await client.publishAsync(
        'sinusiot/alpha/up/pompe-b',
        '{"measurements":{"debit":1}}',
        {
          qos: 1,
        },
      );
      await sleep(1000);
      expect(await count(b.deviceId)).toBe(0);

      // Révoqué : le compte ne se connecte plus.
      await http
        .delete(
          `/api/v1/tenants/${a.tenantId}/mqtt-credentials/${cred.body.id}`,
        )
        .set(root)
        .expect(204);
      await expect(
        connect(cred.body.username, cred.body.password),
      ).rejects.toThrow();
      const list = await http
        .get(`/api/v1/tenants/${a.tenantId}/mqtt-credentials`)
        .set(root)
        .expect(200);
      expect(list.body[0].revokedAt).not.toBeNull();
    });

    it("stocke un événement publié par l'intégration MQTT de ChirpStack", async () => {
      const { deviceId } = await tenantWithDevice(
        'gamma',
        'chirpstack',
        'A84041000181C2E1',
      );
      const client = await connect(
        'chirpstack',
        process.env.MQTT_TEST_CHIRPSTACK_PASSWORD!,
      );
      clients.push(client);
      await client.publishAsync(
        'application/0b2a/device/a84041000181c2e1/event/up',
        JSON.stringify(chirpstackUp),
        { qos: 1 },
      );
      expect(
        await until(
          () => count(deviceId),
          (n) => n === 5,
        ),
      ).toBe(5);
    });

    it('publie un ordre à un objet en envoi direct et reçoit son accusé', async () => {
      const { tenantId, deviceId } = await tenantWithDevice(
        'delta',
        'direct',
        'vanne-1',
      );
      const cred = await http
        .post(`/api/v1/tenants/${tenantId}/mqtt-credentials`)
        .set(root)
        .send({ name: 'automate' })
        .expect(201);
      expect(cred.body).toMatchObject({
        downTopic: 'sinusiot/delta/down/{deviceId}',
        ackTopic: 'sinusiot/delta/ack/{deviceId}',
      });
      const device = await connect(cred.body.username, cred.body.password);
      clients.push(device);
      const received = new Promise<{ id: string; payloadHex: string }>(
        (resolve) =>
          device.on('message', (_t, p) => resolve(JSON.parse(p.toString()))),
      );
      const granted = await device.subscribeAsync('sinusiot/delta/down/+', {
        qos: 1,
      });
      expect(granted[0].qos).toBe(1);
      // Les ordres d'un autre locataire restent hors de portée.
      await expect(
        device.subscribeAsync('sinusiot/alpha/down/+'),
      ).rejects.toThrow();

      const sent = await http
        .post(`/api/v1/devices/${deviceId}/commands`)
        .set(root)
        .send({ fPort: 5, payloadHex: '0a' })
        .expect(201);
      expect(sent.body.status).toBe('SENT');
      const order = await received;
      expect(order).toMatchObject({ id: sent.body.id, payloadHex: '0a' });

      await device.publishAsync(
        'sinusiot/delta/ack/vanne-1',
        JSON.stringify({ id: order.id, ok: true }),
        { qos: 1 },
      );
      const status = await until(
        async () =>
          (
            await prisma.deviceCommand.findUniqueOrThrow({
              where: { id: order.id },
            })
          ).status,
        (s) => s === 'DELIVERED',
      );
      expect(status).toBe('DELIVERED');
    });

    it('refuse les connexions anonymes', async () => {
      await expect(
        mqtt.connectAsync(url!, { reconnectPeriod: 0 }),
      ).rejects.toThrow();
    });
  },
);
