import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { hashPassword } from './../src/auth/password.js';
import { configureApp } from './../src/configure-app.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { UsageService } from './../src/billing/usage.service.js';
import { WebhooksService } from './../src/webhooks/webhooks.service.js';

const PASSWORD = 'mot-de-passe-admin-123';

describe('Offres et comptage de l’usage (e2e)', () => {
  let app: INestApplication<App>;
  let http: ReturnType<typeof request>;
  let prisma: PrismaService;
  let webhooks: WebhooksService;
  let root: Record<string, string>;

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
  });

  beforeEach(async () => {
    await webhooks.idle();
    await prisma.$executeRawUnsafe(
      'TRUNCATE usage_statements, notifications, webhook_deliveries, webhooks, alerts, alert_rules, measurements, uplinks, devices, api_keys, memberships, users, tenants CASCADE',
    );
    await prisma.plan.updateMany({
      data: {
        billingMode: 'ACTIVE',
        pricePerDevice: 300,
        monthlyFee: 0,
        smsIncluded: 0,
        smsPrice: 0,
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
    root = await login('root@exemple.test', PASSWORD);
  });

  afterAll(async () => {
    await prisma.plan.updateMany({
      data: {
        billingMode: 'ACTIVE',
        pricePerDevice: 300,
        monthlyFee: 0,
        smsIncluded: 0,
        smsPrice: 0,
      },
    });
    await webhooks.idle();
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

  async function device(tenantId: string, externalId: string) {
    return (
      await http
        .post(`/api/v1/tenants/${tenantId}/devices`)
        .set(root)
        .send({ name: externalId, source: 'direct', externalId })
        .expect(201)
    ).body.id as string;
  }

  /** `count` messages de l'objet au jour donné. */
  async function traffic(deviceId: string, day: string, count: number) {
    await prisma.uplink.createMany({
      data: Array.from({ length: count }, (_, i) => ({
        time: new Date(`${day}T10:00:${String(i).padStart(2, '0')}Z`),
        messageId: `${deviceId}-${day}-${i}`,
        deviceId,
        receivedAt: new Date(`${day}T10:00:00Z`),
        protocol: 'direct',
        transport: {},
      })),
    });
  }

  it('liste les offres et laisse l’opérateur régler la grille', async () => {
    const plans = await http.get('/api/v1/plans').set(root).expect(200);
    expect(plans.body.map((p: { code: string }) => p.code)).toEqual([
      'EDUCATION',
      'STARTUP',
      'ENTERPRISE',
    ]);
    expect(plans.body[0]).toMatchObject({
      name: 'Éducation',
      pricePerDevice: 300,
    });

    const updated = await http
      .patch('/api/v1/plans/STARTUP')
      .set(root)
      .send({ pricePerDevice: 250, monthlyFee: 10000 })
      .expect(200);
    expect(updated.body).toMatchObject({
      pricePerDevice: 250,
      monthlyFee: 10000,
    });
    await http
      .patch('/api/v1/plans/STARTUP')
      .set(root)
      .send({ pricePerDevice: -1 })
      .expect(400);
    await http
      .patch('/api/v1/plans/STARTUP')
      .set(root)
      .send({ billingMode: 'TOUS' })
      .expect(400);
    await http.patch('/api/v1/plans/GRATUIT').set(root).send({}).expect(400);

    // Un administrateur d'espace lit les offres sans pouvoir les changer.
    const t = await tenant('client', 'Client');
    await http
      .post(`/api/v1/tenants/${t}/members`)
      .set(root)
      .send({
        email: 'admin@exemple.test',
        role: 'ADMIN',
        name: 'Admin',
        password: 'mot-de-passe-123',
      })
      .expect(201);
    const admin = await login('admin@exemple.test', 'mot-de-passe-123');
    await http.get('/api/v1/plans').set(admin).expect(200);
    await http
      .patch('/api/v1/plans/EDUCATION')
      .set(admin)
      .send({ pricePerDevice: 0 })
      .expect(403);
    await http
      .put(`/api/v1/tenants/${t}/plan`)
      .set(admin)
      .send({ planCode: 'EDUCATION' })
      .expect(403);
    await http.get('/api/v1/usage').set(admin).expect(403);
    // Il voit l'usage de son espace.
    await http.get(`/api/v1/tenants/${t}/usage`).set(admin).expect(200);
  });

  it('compte les objets actifs du mois, sous-espaces compris, et calcule le montant', async () => {
    const uni = await tenant('univ', 'Université');
    await http
      .put(`/api/v1/tenants/${uni}/plan`)
      .set(root)
      .send({ planCode: 'EDUCATION' })
      .expect(200);
    const cours = (
      await http
        .post(`/api/v1/tenants/${uni}/subtenants`)
        .set(root)
        .send({ slug: 'tp', name: 'TP IoT' })
        .expect(201)
    ).body.id as string;
    await http
      .put(`/api/v1/tenants/${cours}/plan`)
      .set(root)
      .send({ planCode: 'STARTUP' })
      .expect(409);

    const a = await device(uni, 'a');
    const b = await device(uni, 'b');
    await device(uni, 'muet'); // enregistré mais silencieux : non facturé
    const c = await device(cours, 'c');
    await traffic(a, '2026-11-03', 5);
    await traffic(a, '2026-11-20', 3);
    await traffic(b, '2026-10-31', 4); // mois précédent
    await traffic(c, '2026-11-15', 2);
    // SMS d'alerte du sous-espace : deux par la plateforme, un par un compte propre, un en échec.
    const rule = await prisma.alertRule.create({
      data: {
        tenantId: cours,
        name: 'Silence',
        kind: 'SILENCE',
        silenceMinutes: 60,
      },
    });
    const alert = await prisma.alert.create({
      data: {
        tenantId: cours,
        ruleId: rule.id,
        deviceId: c,
        severity: 'WARNING',
        message: 'silence',
      },
    });
    const sentAt = new Date('2026-11-16T08:00:00Z');
    await prisma.notification.createMany({
      data: [
        {
          alertId: alert.id,
          channel: 'SMS',
          to: '+22900000001',
          event: 'opened',
          ok: true,
          route: 'platform',
          sentAt,
        },
        {
          alertId: alert.id,
          channel: 'SMS',
          to: '+22900000002',
          event: 'opened',
          ok: true,
          route: 'platform',
          sentAt,
        },
        {
          alertId: alert.id,
          channel: 'SMS',
          to: '+22900000003',
          event: 'opened',
          ok: true,
          route: 'tenant',
          sentAt,
        },
        {
          alertId: alert.id,
          channel: 'SMS',
          to: '+22900000004',
          event: 'opened',
          ok: false,
          route: 'platform',
          sentAt,
        },
      ],
    });
    await http
      .patch('/api/v1/plans/EDUCATION')
      .set(root)
      .send({ smsIncluded: 1, smsPrice: 25 })
      .expect(200);

    const nov = await http
      .get(`/api/v1/tenants/${uni}/usage?month=2026-11`)
      .set(root)
      .expect(200);
    expect(nov.body).toMatchObject({
      month: '2026-11',
      provisional: true,
      plan: { code: 'EDUCATION', pricePerDevice: 300 },
      declaredDevices: 4,
      activeDevices: 2,
      messages: 10,
      smsPlatform: 2,
      charges: { devices: 600, smsBilled: 1, sms: 25, total: 625 },
      currency: 'XOF',
    });
    expect(nov.body.spaces).toEqual([
      expect.objectContaining({
        name: 'Université',
        activeDevices: 1,
        messages: 8,
      }),
      expect.objectContaining({
        name: 'TP IoT',
        activeDevices: 1,
        messages: 2,
      }),
    ]);

    // Un sous-espace renvoie vers son parent.
    await http.get(`/api/v1/tenants/${cours}/usage`).set(root).expect(409);
    await http
      .get(`/api/v1/tenants/${uni}/usage?month=2026-13`)
      .set(root)
      .expect(400);

    // Vue de la plateforme : tous les espaces principaux, avec ou sans offre.
    await tenant('sans-offre', 'Sans offre');
    const all = await http
      .get('/api/v1/usage?month=2026-11')
      .set(root)
      .expect(200);
    expect(
      all.body.map((r: { slug: string; charges: { total: number } }) => [
        r.slug,
        r.charges.total,
      ]),
    ).toEqual([
      ['sans-offre', 0],
      ['univ', 625],
    ]);

    const csv = await http
      .get('/api/v1/usage/export.csv?month=2026-11')
      .set(root)
      .expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.headers['content-disposition']).toContain('usage-2026-11.csv');
    expect(csv.text).toContain(
      '2026-11;Université;univ;Éducation;en cours;actifs;4;4;2;2;10;2;300;0;1;25;600;25;625',
    );
  });

  it('compte au choix tous les objets que le client n’a pas désactivés', async () => {
    const t = await tenant('client', 'Client');
    await http
      .put(`/api/v1/tenants/${t}/plan`)
      .set(root)
      .send({ planCode: 'STARTUP' })
      .expect(200);
    const a = await device(t, 'a');
    await device(t, 'b'); // muet mais actif
    const c = await device(t, 'c');
    await http
      .patch(`/api/v1/devices/${c}`)
      .set(root)
      .send({ enabled: false })
      .expect(200);
    await traffic(a, '2026-11-03', 2);

    const before = await http
      .get(`/api/v1/tenants/${t}/usage?month=2026-11`)
      .set(root)
      .expect(200);
    expect(before.body).toMatchObject({
      billingMode: 'ACTIVE',
      billedDevices: 1,
      charges: { total: 300 },
    });

    await http
      .patch('/api/v1/plans/STARTUP')
      .set(root)
      .send({ billingMode: 'REGISTERED' })
      .expect(200);
    const after = await http
      .get(`/api/v1/tenants/${t}/usage?month=2026-11`)
      .set(root)
      .expect(200);
    expect(after.body).toMatchObject({
      billingMode: 'REGISTERED',
      declaredDevices: 3,
      enabledDevices: 2,
      activeDevices: 1,
      billedDevices: 2,
      charges: { devices: 600, total: 600 },
    });

    await http.post('/api/v1/usage/close?month=2026-11').set(root).expect(201);
    const closed = await http
      .get(`/api/v1/tenants/${t}/usage?month=2026-11`)
      .set(root)
      .expect(200);
    expect(closed.body).toMatchObject({
      provisional: false,
      billingMode: 'REGISTERED',
      billedDevices: 2,
      charges: { total: 600 },
    });
  });

  it('fige le relevé d’un mois terminé, qui ne bouge plus ensuite', async () => {
    const t = await tenant('client', 'Client');
    await http
      .put(`/api/v1/tenants/${t}/plan`)
      .set(root)
      .send({ planCode: 'ENTERPRISE' })
      .expect(200);
    const a = await device(t, 'a');
    await traffic(a, '2026-10-10', 3);

    const current = new Date().toISOString().slice(0, 7);
    await http
      .post(`/api/v1/usage/close?month=${current}`)
      .set(root)
      .expect(409);

    const closed = await http
      .post('/api/v1/usage/close?month=2026-10')
      .set(root)
      .expect(201);
    expect(closed.body).toEqual({ month: '2026-10', closed: 1 });
    // Deuxième clôture : rien de nouveau.
    await http
      .post('/api/v1/usage/close?month=2026-10')
      .set(root)
      .expect(201)
      .expect({ month: '2026-10', closed: 0 });

    // Changements après la clôture : prix, nouveaux messages.
    await http
      .patch('/api/v1/plans/ENTERPRISE')
      .set(root)
      .send({ pricePerDevice: 1000 })
      .expect(200);
    await traffic(await device(t, 'b'), '2026-10-12', 1);

    const oct = await http
      .get(`/api/v1/tenants/${t}/usage?month=2026-10`)
      .set(root)
      .expect(200);
    expect(oct.body).toMatchObject({
      provisional: false,
      activeDevices: 1,
      messages: 3,
      plan: { code: 'ENTERPRISE', name: 'Entreprise', pricePerDevice: 300 },
      charges: { total: 300 },
    });
    const history = await http
      .get(`/api/v1/tenants/${t}/usage/history`)
      .set(root)
      .expect(200);
    expect(history.body.map((r: { month: string }) => r.month)).toEqual([
      '2026-10',
    ]);

    // Le relevé survit à la suppression de l'espace.
    await prisma.device.deleteMany({ where: { tenantId: t } });
    await http.delete(`/api/v1/tenants/${t}`).set(root).expect(204);
    const all = await http
      .get('/api/v1/usage?month=2026-10')
      .set(root)
      .expect(200);
    expect(all.body).toEqual([
      expect.objectContaining({
        tenantId: null,
        slug: 'client',
        provisional: false,
      }),
    ]);
  });

  it('la tâche du 1er du mois clôture le mois précédent', async () => {
    const t = await tenant('client', 'Client');
    await app.get(UsageService).closePreviousMonth();
    const count = await prisma.usageStatement.count({ where: { tenantId: t } });
    expect(count).toBe(1);
  });
});
