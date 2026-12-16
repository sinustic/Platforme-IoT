import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { hashPassword } from './../src/auth/password.js';
import { configureApp } from './../src/configure-app.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

const PASSWORD = 'mot-de-passe-lecteur-123';
const GW = '0016c001f1500099';
const START = new Date('2027-02-01T00:00:00Z');
const at = (minutes: number) => new Date(START.getTime() + minutes * 60_000);

describe('Indicateurs de qualité (e2e)', () => {
  let app: INestApplication<App>;
  let http: ReturnType<typeof request>;
  let prisma: PrismaService;
  let viewer: Record<string, string>;
  let root: Record<string, string>;
  let tenantId: string;
  let otherTenantId: string;
  let sensorId: string;
  let directId: string;
  const range = {
    from: at(-60).toISOString(),
    to: at(48 * 60).toISOString(),
  };

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    configureApp(app);
    await app.init();
    http = request(app.getHttpServer());
    prisma = app.get(PrismaService);

    await prisma.$executeRawUnsafe(
      'TRUNCATE notifications, alerts, alert_rules, measurements, uplinks, devices, gateway_incidents, gateways, memberships, users, tenants CASCADE',
    );
    const tenant = await prisma.tenant.create({
      data: { slug: 'crues', name: 'Crues (essai)' },
    });
    const other = await prisma.tenant.create({
      data: { slug: 'autre', name: 'Autre' },
    });
    tenantId = tenant.id;
    otherTenantId = other.id;

    // Capteur LoRaWAN : une trame toutes les 10 min pendant 48 h (fCnt 0 à 287),
    // dix trames perdues (fCnt 100 à 109), 3 trames sur 4 en SF7.
    const sensor = await prisma.device.create({
      data: {
        tenantId,
        name: 'Niveau pont A',
        source: 'chirpstack',
        externalId: 'a840410000000001',
      },
    });
    sensorId = sensor.id;
    const uplinks = [];
    const measurements = [];
    for (let f = 0; f < 288; f++) {
      if (f >= 100 && f < 110) continue;
      const time = at(f * 10);
      uplinks.push({
        time,
        messageId: `m-${f}`,
        deviceId: sensor.id,
        receivedAt: time,
        protocol: 'lorawan',
        transport: {
          protocol: 'lorawan',
          devEui: 'a840410000000001',
          fCnt: f,
          spreadingFactor: f % 4 === 3 ? 10 : 7,
          gateways: [{ gatewayId: GW.toUpperCase(), rssi: -100, snr: 5 }],
        },
      });
      // Batterie : 90 % au départ, -0,1 point par jour.
      measurements.push({
        time,
        deviceId: sensor.id,
        name: 'battery',
        valueNum: 90 - (0.1 * f * 10) / 1440,
      });
    }
    // Retransmission de la dernière trame (même compteur) : pas comptée deux fois.
    uplinks.push({
      ...uplinks[uplinks.length - 1],
      time: at(287 * 10 + 1),
      receivedAt: at(287 * 10 + 1),
      messageId: 'm-287-bis',
    });
    await prisma.uplink.createMany({ data: uplinks });
    await prisma.measurement.createMany({ data: measurements });

    // Objet en envoi direct : pas de compteur de trames.
    const direct = await prisma.device.create({
      data: {
        tenantId,
        name: 'Armoire feux',
        source: 'direct',
        externalId: 'feux-1',
      },
    });
    directId = direct.id;
    await prisma.uplink.createMany({
      data: [0, 5, 10].map((m) => ({
        time: at(m),
        messageId: `d-${m}`,
        deviceId: direct.id,
        receivedAt: at(m),
        protocol: 'http',
        transport: { protocol: 'http' },
      })),
    });

    // Objet d'un autre espace : n'apparaît pas.
    const foreign = await prisma.device.create({
      data: {
        tenantId: other.id,
        name: 'Étranger',
        source: 'direct',
        externalId: 'x',
      },
    });
    await prisma.uplink.create({
      data: {
        time: at(0),
        messageId: 'x-0',
        deviceId: foreign.id,
        receivedAt: at(0),
        protocol: 'http',
        transport: { protocol: 'http' },
      },
    });

    // Alerte de seuil : mesure à t+600 min, SMS envoyé 75 s plus tard.
    await prisma.measurement.create({
      data: {
        time: at(600),
        deviceId: sensor.id,
        name: 'water_level',
        valueNum: 3.2,
      },
    });
    const rule = await prisma.alertRule.create({
      data: {
        tenantId,
        deviceId: sensor.id,
        name: 'Crue',
        kind: 'THRESHOLD',
        measurement: 'water_level',
        operator: 'gt',
        threshold: 3,
        smsTo: ['+22901000000'],
      },
    });
    const alert = await prisma.alert.create({
      data: {
        tenantId,
        ruleId: rule.id,
        deviceId: sensor.id,
        severity: 'CRITICAL',
        message: 'Crue',
        value: 3.2,
        openedAt: new Date(at(600).getTime() + 5_000),
      },
    });
    await prisma.notification.createMany({
      data: [
        {
          alertId: alert.id,
          channel: 'SMS',
          to: '+22901000000',
          event: 'opened',
          ok: false,
          sentAt: new Date(at(600).getTime() + 10_000),
        },
        {
          alertId: alert.id,
          channel: 'SMS',
          to: '+22901000000',
          event: 'opened',
          ok: true,
          sentAt: new Date(at(600).getTime() + 75_000),
        },
      ],
    });

    // Passerelle hors ligne une heure sur les 49 h de la période.
    await prisma.gateway.create({
      data: {
        id: GW,
        name: 'Toit Cotonou',
        state: 'ONLINE',
        lastSeenAt: at(48 * 60),
        createdAt: new Date('2027-01-01T00:00:00Z'),
        incidents: { create: { startedAt: at(120), endedAt: at(180) } },
      },
    });

    const user = await prisma.user.create({
      data: {
        email: 'lecteur@exemple.test',
        name: 'Lecteur',
        passwordHash: await hashPassword(PASSWORD),
        memberships: { create: { tenantId, role: 'VIEWER' } },
      },
    });
    await prisma.user.create({
      data: {
        email: 'root@exemple.test',
        name: 'Root',
        isSuperAdmin: true,
        passwordHash: await hashPassword(PASSWORD),
      },
    });
    viewer = await login(user.email);
    root = await login('root@exemple.test');
  });

  afterAll(async () => {
    await app.close();
  });

  async function login(email: string) {
    const res = await http
      .post('/api/v1/auth/login')
      .send({ email, password: PASSWORD })
      .expect(200);
    return { Authorization: `Bearer ${res.body.accessToken}` };
  }

  it('calcule les indicateurs d’un espace', async () => {
    const res = await http
      .get(`/api/v1/tenants/${tenantId}/quality`)
      .query(range)
      .set(viewer)
      .expect(200);
    const r = res.body;
    const sensor = r.devices.find(
      (d: { deviceId: string }) => d.deviceId === sensorId,
    );
    expect(sensor).toMatchObject({
      frames: 279,
      received: 278,
      expected: 288,
      deliveryRate: 0.9653,
      longestGapMinutes: 110,
      lowSfShare: 0.7455, // 208 trames en SF7 sur 279
      rssi: -100,
      snr: 5,
      verdicts: {
        delivery: 'ok',
        lowSf: 'ok',
        autonomy: 'ko',
        continuous: 'ko',
      },
    });
    expect(sensor.continuousDays).toBeCloseTo(1770 / 1440 + 1 / 1440, 2);
    expect(sensor.battery).toMatchObject({ name: 'battery', unit: '%' });
    expect(sensor.battery.slopePerDay).toBeCloseTo(-0.1, 3);
    expect(sensor.battery.autonomyDays).toBeGreaterThan(890);
    expect(sensor.battery.autonomyDays).toBeLessThan(900);

    const direct = r.devices.find(
      (d: { deviceId: string }) => d.deviceId === directId,
    );
    expect(direct).toMatchObject({
      frames: 3,
      expected: null,
      deliveryRate: null,
      longestGapMinutes: 5,
      verdicts: { delivery: 'na' },
    });
    expect(r.devices).toHaveLength(2);

    expect(r.alertDelays).toEqual([
      expect.objectContaining({ rule: 'Crue', delaySeconds: 75 }),
    ]);
    expect(r.summary).toMatchObject({
      devices: 2,
      activeDevices: 2,
      deliveryRate: 0.9653,
      alerts: { count: 1, maxSeconds: 75, withinTarget: 1 },
      verdicts: { delivery: 'ok', alertDelay: 'ok', availability: 'ko' },
    });
    expect(r.gateways).toEqual([
      expect.objectContaining({
        id: GW,
        outages: 1,
        downMinutes: 60,
        verdict: 'ko',
      }),
    ]);
    expect(r.gateways[0].availability).toBeCloseTo(1 - 1 / 49, 4);
  });

  it('exporte les tableaux en CSV', async () => {
    const res = await http
      .get(`/api/v1/tenants/${tenantId}/quality/export.csv`)
      .query({ ...range, table: 'alerts', sep: 'semicolon' })
      .set(viewer)
      .expect(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    const lines = res.text.replace('﻿', '').trim().split('\r\n');
    expect(lines[0]).toBe(
      'alert_id;device_id;device_name;rule;measured_at;sms_at;delay_seconds',
    );
    expect(lines[1]).toMatch(/;Crue;.*;75$/);

    const devices = await http
      .get(`/api/v1/tenants/${tenantId}/quality/export.csv`)
      .query(range)
      .set(viewer)
      .expect(200);
    expect(devices.text.split('\r\n')[0]).toMatch(
      /^device_id,device_name,frames/,
    );
  });

  it('isole les espaces et réserve la vue réseau', async () => {
    await http
      .get(`/api/v1/tenants/${otherTenantId}/quality`)
      .set(viewer)
      .expect(404);
    await http.get('/api/v1/network/quality').set(viewer).expect(403);
    const res = await http
      .get('/api/v1/network/quality')
      .query(range)
      .set(root)
      .expect(200);
    expect(res.body.summary).toMatchObject({
      devices: 3,
      frames: 279 + 3 + 1,
      deliveryRate: 0.9653,
      longestIngestGapMinutes: 110,
    });
  });

  it('refuse une période invalide', async () => {
    await http
      .get(`/api/v1/tenants/${tenantId}/quality`)
      .query({ from: range.to, to: range.from })
      .set(viewer)
      .expect(400);
  });
});
