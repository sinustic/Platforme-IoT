import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { hashPassword } from './../src/auth/password.js';
import { configureApp } from './../src/configure-app.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

const PASSWORD = 'mot-de-passe-admin-123';

describe('Tableaux de bord partagés (e2e)', () => {
  let app: INestApplication<App>;
  let http: ReturnType<typeof request>;
  let prisma: PrismaService;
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
  });

  beforeEach(async () => {
    await prisma.$executeRawUnsafe(
      'TRUNCATE dashboard_shares, alerts, alert_rules, measurements, uplinks, devices, api_keys, memberships, users, tenants CASCADE',
    );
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

  async function device(tenantId: string, name: string, externalId: string) {
    return (
      await http
        .post(`/api/v1/tenants/${tenantId}/devices`)
        .set(root)
        .send({ name, source: 'direct', externalId })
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

  async function setup() {
    const t = await tenant('alpha', 'Commune d’Alpha');
    const river = await device(t, 'Niveau, pont nord', 'riviere-1');
    const hidden = await device(t, 'Compteur interne', 'interne-1');
    const now = Date.now();
    await prisma.measurement.createMany({
      data: [
        ...[3, 2, 1].map((h, i) => ({
          deviceId: river,
          name: 'water_level',
          time: new Date(now - h * 3600_000),
          valueNum: 1.2 + i * 0.1,
        })),
        {
          deviceId: river,
          name: 'battery',
          time: new Date(now - 3600_000),
          valueNum: 87,
        },
        {
          deviceId: hidden,
          name: 'water_level',
          time: new Date(now - 3600_000),
          valueNum: 9,
        },
      ],
    });
    const rule = await prisma.alertRule.create({
      data: {
        tenantId: t,
        deviceId: river,
        name: 'Crue',
        kind: 'THRESHOLD',
        severity: 'CRITICAL',
        measurement: 'water_level',
        operator: 'gt',
        threshold: 1.3,
      },
    });
    await prisma.alert.create({
      data: {
        tenantId: t,
        ruleId: rule.id,
        deviceId: river,
        severity: 'CRITICAL',
        message: 'water_level > 1,3',
        value: 1.4,
      },
    });
    return { t, river, hidden };
  }

  it('partage les objets choisis, sans compte et en lecture seule', async () => {
    const { t, river, hidden } = await setup();
    const created = await http
      .post(`/api/v1/tenants/${t}/shares`)
      .set(root)
      .send({
        title: 'Niveau des cours d’eau',
        description: 'Relevés publics pour la mairie',
        deviceIds: [river],
        measurements: ['water_level'],
      })
      .expect(201);
    const { token, id } = created.body;
    expect(token).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(created.body.createdBy.name).toBe('Root');

    const res = await http.get(`/api/v1/shared/${token}`).expect(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-robots-tag']).toContain('noindex');
    expect(res.body).toMatchObject({
      title: 'Niveau des cours d’eau',
      description: 'Relevés publics pour la mairie',
      producer: 'Commune d’Alpha',
      showAlerts: true,
    });
    expect(res.body.devices).toHaveLength(1);
    const d = res.body.devices[0];
    expect(d.id).toBe(river);
    // Ni identifiant chez la source, ni grandeur non partagée.
    expect(d.externalId).toBeUndefined();
    expect(Object.keys(d.latest)).toEqual(['water_level']);
    expect(d.latest.water_level.value).toBeCloseTo(1.4);
    expect(res.body.alerts).toHaveLength(1);
    expect(res.body.alerts[0]).toMatchObject({
      deviceName: 'Niveau, pont nord',
      severity: 'CRITICAL',
    });

    // Courbe : objet et grandeur partagés seulement, 90 jours au plus.
    const from = new Date(Date.now() - 86_400_000).toISOString();
    const series = await http
      .get(`/api/v1/shared/${token}/devices/${river}/series`)
      .query({ name: 'water_level', from })
      .expect(200);
    expect(series.body.points.length).toBeGreaterThan(0);
    await http
      .get(`/api/v1/shared/${token}/devices/${river}/series`)
      .query({ name: 'battery', from })
      .expect(404);
    await http
      .get(`/api/v1/shared/${token}/devices/${hidden}/series`)
      .query({ name: 'water_level', from })
      .expect(404);
    await http
      .get(`/api/v1/shared/${token}/devices/${river}/series`)
      .query({ name: 'water_level', from: '2026-01-01T00:00:00Z' })
      .expect(400);

    // Le lien ne donne accès à rien d'autre.
    await http.get(`/api/v1/devices/${river}`).expect(401);
    await http
      .get(`/api/v1/devices/${river}`)
      .set({ Authorization: `Bearer ${token}` })
      .expect(401);

    // Consultations comptées.
    await new Promise((r) => setTimeout(r, 50));
    const listed = await http
      .get(`/api/v1/tenants/${t}/shares`)
      .set(root)
      .expect(200);
    expect(listed.body[0]).toMatchObject({ id, viewCount: 1 });
    expect(listed.body[0].lastViewedAt).not.toBeNull();
  });

  it('masque les alertes sur demande et suit les modifications', async () => {
    const { t, river, hidden } = await setup();
    const { id, token } = (
      await http
        .post(`/api/v1/tenants/${t}/shares`)
        .set(root)
        .send({
          title: 'Tableau',
          deviceIds: [hidden, river],
          showAlerts: false,
        })
        .expect(201)
    ).body;
    let res = await http.get(`/api/v1/shared/${token}`).expect(200);
    expect(res.body.alerts).toBeNull();
    // Ordre choisi conservé, toutes les grandeurs.
    expect(res.body.devices.map((d: { id: string }) => d.id)).toEqual([
      hidden,
      river,
    ]);
    expect(Object.keys(res.body.devices[1].latest).sort()).toEqual([
      'battery',
      'water_level',
    ]);

    await http
      .patch(`/api/v1/shares/${id}`)
      .set(root)
      .send({ deviceIds: [river], description: null, showAlerts: true })
      .expect(200);
    res = await http.get(`/api/v1/shared/${token}`).expect(200);
    expect(res.body.devices).toHaveLength(1);
    expect(res.body.alerts).toHaveLength(1);

    // Un objet supprimé disparaît du tableau.
    await prisma.device.delete({ where: { id: river } });
    res = await http.get(`/api/v1/shared/${token}`).expect(200);
    expect(res.body.devices).toEqual([]);
    expect(res.body.alerts).toEqual([]);
  });

  it('nouveau lien, expiration et suppression coupent l’accès', async () => {
    const { t, river } = await setup();
    const { id, token } = (
      await http
        .post(`/api/v1/tenants/${t}/shares`)
        .set(root)
        .send({ title: 'Tableau', deviceIds: [river] })
        .expect(201)
    ).body;

    const rotated = await http
      .post(`/api/v1/shares/${id}/rotate-token`)
      .set(root)
      .expect(200);
    expect(rotated.body.token).not.toBe(token);
    await http.get(`/api/v1/shared/${token}`).expect(404);
    await http.get(`/api/v1/shared/${rotated.body.token}`).expect(200);

    await http
      .patch(`/api/v1/shares/${id}`)
      .set(root)
      .send({ expiresAt: '2020-01-01T00:00:00Z' })
      .expect(400);
    await prisma.dashboardShare.update({
      where: { id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await http.get(`/api/v1/shared/${rotated.body.token}`).expect(410);
    await http
      .patch(`/api/v1/shares/${id}`)
      .set(root)
      .send({ expiresAt: null })
      .expect(200);
    await http.get(`/api/v1/shared/${rotated.body.token}`).expect(200);

    await http.delete(`/api/v1/shares/${id}`).set(root).expect(204);
    await http.get(`/api/v1/shared/${rotated.body.token}`).expect(404);
    await http.get('/api/v1/shared/pas-un-jeton').expect(404);
  });

  it('réserve la gestion aux administrateurs de l’espace', async () => {
    const { t, river } = await setup();
    const other = await tenant('beta', 'Beta');
    const foreign = await device(other, 'Autre', 'autre-1');

    // Objet d'un autre espace refusé.
    await http
      .post(`/api/v1/tenants/${t}/shares`)
      .set(root)
      .send({ title: 'Tableau', deviceIds: [river, foreign] })
      .expect(400);

    const { id } = (
      await http
        .post(`/api/v1/tenants/${t}/shares`)
        .set(root)
        .send({ title: 'Tableau', deviceIds: [river] })
        .expect(201)
    ).body;

    const operator = await member(t, 'op@exemple.test', 'OPERATOR');
    await http.get(`/api/v1/tenants/${t}/shares`).set(operator).expect(200);
    await http
      .post(`/api/v1/tenants/${t}/shares`)
      .set(operator)
      .send({ title: 'Tableau', deviceIds: [river] })
      .expect(403);
    await http.delete(`/api/v1/shares/${id}`).set(operator).expect(403);

    const viewer = await member(t, 'v@exemple.test', 'VIEWER');
    await http.get(`/api/v1/tenants/${t}/shares`).set(viewer).expect(403);

    const outsider = await member(other, 'b@exemple.test', 'ADMIN');
    await http.get(`/api/v1/shares/${id}`).set(outsider).expect(404);
    await http
      .patch(`/api/v1/shares/${id}`)
      .set(outsider)
      .send({ title: 'Piraté' })
      .expect(404);

    const key = (
      await http
        .post(`/api/v1/tenants/${t}/api-keys`)
        .set(root)
        .send({ name: 'app' })
        .expect(201)
    ).body.key as string;
    await http
      .get(`/api/v1/tenants/${t}/shares`)
      .set({ 'X-API-Key': key })
      .expect(403);
  });
});
