import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { hashPassword } from './../src/auth/password.js';
import { configureApp } from './../src/configure-app.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { WebhooksService } from './../src/webhooks/webhooks.service.js';

const PASSWORD = 'mot-de-passe-admin-123';

describe('Sous-espaces et SMS par locataire (e2e)', () => {
  let app: INestApplication<App>;
  let http: ReturnType<typeof request>;
  let prisma: PrismaService;
  let webhooks: WebhooksService;
  let root: Record<string, string>;
  // Faux agrégateur SMS.
  let aggregator: Server;
  let aggregatorUrl: string;
  let smsReceived: { headers: Record<string, unknown>; body: string }[] = [];

  beforeAll(async () => {
    process.env.SECRETS_KEY ??= 'cle-de-test-suffisamment-longue-pour-aes';
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    configureApp(app);
    await app.init();
    http = request(app.getHttpServer());
    prisma = app.get(PrismaService);
    webhooks = app.get(WebhooksService);
    aggregator = createServer((req, res) => {
      let body = '';
      req.on('data', (c: Buffer) => (body += c.toString()));
      req.on('end', () => {
        smsReceived.push({ headers: req.headers, body });
        res.writeHead(200).end('{"status":"queued"}');
      });
    });
    await new Promise<void>((r) => aggregator.listen(0, '127.0.0.1', r));
    aggregatorUrl = `http://127.0.0.1:${(aggregator.address() as AddressInfo).port}/sms`;
  });

  beforeEach(async () => {
    await webhooks.idle();
    await prisma.$executeRawUnsafe(
      'TRUNCATE notifications, webhook_deliveries, webhooks, alerts, alert_rules, measurements, uplinks, devices, api_keys, memberships, users, tenants CASCADE',
    );
    smsReceived = [];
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
    aggregator.close();
  });

  async function login(email: string, password: string) {
    const res = await http
      .post('/api/v1/auth/login')
      .send({ email, password })
      .expect(200);
    return { Authorization: `Bearer ${res.body.accessToken}` };
  }

  async function tenant(slug: string, name = 'Université') {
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

  const device = (
    auth: Record<string, string>,
    tenantId: string,
    externalId: string,
  ) =>
    http
      .post(`/api/v1/tenants/${tenantId}/devices`)
      .set(auth)
      .send({ name: externalId, source: 'direct', externalId });

  async function until(ok: () => Promise<boolean>) {
    for (let i = 0; i < 100 && !(await ok()); i++)
      await new Promise((r) => setTimeout(r, 50));
    expect(await ok()).toBe(true);
  }

  describe('sous-espaces', () => {
    it('crée des sous-espaces, hérite des rôles et isole les membres', async () => {
      const uni = await tenant('univ-abc');
      const admin = await member(uni, 'admin@exemple.test', 'ADMIN');
      await http
        .patch(`/api/v1/tenants/${uni}`)
        .set(root)
        .send({ maxSubtenants: 2 })
        .expect(200);

      const cours = await http
        .post(`/api/v1/tenants/${uni}/subtenants`)
        .set(admin)
        .send({ slug: 'cours-iot', name: 'Cours IoT, L3' })
        .expect(201);
      expect(cours.body).toMatchObject({
        slug: 'univ-abc-cours-iot',
        parentId: uni,
      });
      expect(cours.body.smsProviderConfig).toBeUndefined();
      const coursId = cours.body.id as string;

      // L'administrateur du parent administre le sous-espace sans y être membre.
      await device(admin, coursId, 'capteur-tp1').expect(201);
      const list = await http.get('/api/v1/tenants').set(admin).expect(200);
      expect(list.body.map((t: { slug: string }) => t.slug).sort()).toEqual([
        'univ-abc',
        'univ-abc-cours-iot',
      ]);

      const me = await http.get('/api/v1/auth/me').set(admin).expect(200);
      expect(me.body.tenants).toContainEqual(
        expect.objectContaining({ id: coursId, parentId: uni, role: 'ADMIN' }),
      );

      // Un étudiant membre du sous-espace seulement ne voit pas le parent.
      const student = await member(coursId, 'etu@exemple.test', 'OPERATOR');
      await http.get(`/api/v1/tenants/${uni}`).set(student).expect(404);
      await http.get(`/api/v1/tenants/${coursId}`).set(student).expect(200);
      await http
        .post(`/api/v1/tenants/${coursId}/subtenants`)
        .set(student)
        .send({ slug: 'x-y', name: 'Interdit' })
        .expect(403);

      // Pas de sous-espace dans un sous-espace, et quota de sous-espaces.
      await http
        .post(`/api/v1/tenants/${coursId}/subtenants`)
        .set(admin)
        .send({ slug: 'td-1', name: 'TD 1' })
        .expect(400);
      await http
        .post(`/api/v1/tenants/${uni}/subtenants`)
        .set(admin)
        .send({ slug: 'cours-reseaux', name: 'Réseaux' })
        .expect(201);
      await http
        .post(`/api/v1/tenants/${uni}/subtenants`)
        .set(admin)
        .send({ slug: 'cours-3', name: 'Troisième' })
        .expect(409);

      const subs = await http
        .get(`/api/v1/tenants/${uni}/subtenants`)
        .set(admin)
        .expect(200);
      expect(subs.body).toHaveLength(2);

      // Suppression refusée tant qu'il reste des objets.
      await http.delete(`/api/v1/tenants/${coursId}`).set(admin).expect(409);
    });

    it('applique les quotas d’objets du sous-espace et du parent', async () => {
      const uni = await tenant('univ-q');
      const admin = await member(uni, 'admin@exemple.test', 'ADMIN');
      await http
        .patch(`/api/v1/tenants/${uni}`)
        .set(root)
        .send({ maxDevices: 3 })
        .expect(200);
      // L'administrateur ne peut pas relever le quota de son propre espace.
      await http
        .patch(`/api/v1/tenants/${uni}`)
        .set(admin)
        .send({ maxDevices: 100 })
        .expect(403);

      const sub = (
        await http
          .post(`/api/v1/tenants/${uni}/subtenants`)
          .set(admin)
          .send({ slug: 'tp', name: 'TP', maxDevices: 1 })
          .expect(201)
      ).body.id as string;

      await device(admin, sub, 'd1').expect(201);
      const full = await device(admin, sub, 'd2').expect(409);
      expect(full.body.message).toMatch(/quota d'objets atteint/);

      await http
        .patch(`/api/v1/tenants/${sub}`)
        .set(admin)
        .send({ maxDevices: null })
        .expect(200);
      await device(admin, sub, 'd2').expect(201);
      await device(admin, uni, 'd3').expect(201);
      const parentFull = await device(admin, sub, 'd4').expect(409);
      expect(parentFull.body.message).toMatch(/espace parent/);
    });
  });

  describe('SMS par locataire', () => {
    async function ruleWithSms(auth: Record<string, string>, tenantId: string) {
      await http
        .post(`/api/v1/tenants/${tenantId}/alert-rules`)
        .set(auth)
        .send({
          name: 'Froid',
          kind: 'THRESHOLD',
          severity: 'CRITICAL',
          measurement: 'temperature',
          operator: 'gt',
          threshold: 8,
          smsTo: ['+22901000000'],
        })
        .expect(201);
      const key = (
        await http
          .post(`/api/v1/tenants/${tenantId}/api-keys`)
          .set(root)
          .send({ name: 'app' })
          .expect(201)
      ).body.key as string;
      return { 'X-API-Key': key };
    }

    const breach = (
      key: Record<string, string>,
      externalId: string,
      v: number,
    ) =>
      http
        .post('/api/v1/ingest/direct')
        .set(key)
        .send({
          deviceId: externalId,
          timestamp: new Date().toISOString(),
          measurements: { temperature: v },
        })
        .expect(202);

    const smsNotes = () =>
      prisma.notification.findMany({
        where: { channel: 'SMS' },
        orderBy: { sentAt: 'asc' },
      });

    it('envoie par le compte propre du locataire, secrets masqués', async () => {
      const uni = await tenant('univ-sms');
      const admin = await member(uni, 'admin@exemple.test', 'ADMIN');

      await http
        .put(`/api/v1/tenants/${uni}/sms`)
        .set(admin)
        .send({
          mode: 'OWN',
          provider: 'http',
          url: aggregatorUrl,
          headerName: 'X-Api-Key',
          headerValue: 'cle-secrete-agregateur',
          contentType: 'json',
          body: '{"to":"{{to}}","msg":"{{text}}","from":"{{from}}"}',
          from: 'UNIV',
        })
        .expect(200);
      const stored = await prisma.tenant.findUniqueOrThrow({
        where: { id: uni },
      });
      expect(stored.smsProviderConfig).not.toContain('cle-secrete');

      const settings = await http
        .get(`/api/v1/tenants/${uni}/sms`)
        .set(admin)
        .expect(200);
      expect(settings.body).toMatchObject({
        mode: 'OWN',
        config: { provider: 'http', headerValue: '••••teur', from: 'UNIV' },
      });

      // Mise à jour sans renvoyer le secret : il est conservé.
      await http
        .put(`/api/v1/tenants/${uni}/sms`)
        .set(admin)
        .send({
          mode: 'OWN',
          provider: 'http',
          url: aggregatorUrl,
          headerName: 'X-Api-Key',
          contentType: 'json',
          body: '{"to":"{{to}}","msg":"{{text}}"}',
        })
        .expect(200);

      // Un sous-espace hérite du compte de son parent.
      const sub = (
        await http
          .post(`/api/v1/tenants/${uni}/subtenants`)
          .set(admin)
          .send({ slug: 'tp', name: 'TP' })
          .expect(201)
      ).body.id as string;
      await http
        .put(`/api/v1/tenants/${sub}/sms`)
        .set(admin)
        .send({ mode: 'PLATFORM' })
        .expect(409);
      const inherited = await http
        .get(`/api/v1/tenants/${sub}/sms`)
        .set(admin)
        .expect(200);
      expect(inherited.body).toMatchObject({
        mode: 'OWN',
        inherited: { id: uni },
      });

      await device(admin, sub, 'frigo').expect(201);
      const key = await ruleWithSms(admin, sub);
      await breach(key, 'frigo', 9.5);
      await until(async () => (await smsNotes()).length === 1);
      expect(smsReceived).toHaveLength(1);
      expect(smsReceived[0].headers['x-api-key']).toBe(
        'cle-secrete-agregateur',
      );
      expect(JSON.parse(smsReceived[0].body)).toMatchObject({
        to: '+22901000000',
      });
      expect((await smsNotes())[0]).toMatchObject({
        ok: true,
        route: 'tenant',
      });

      // Les membres non administrateurs ne voient pas les réglages.
      const viewer = await member(uni, 'v@exemple.test', 'VIEWER');
      await http.get(`/api/v1/tenants/${uni}/sms`).set(viewer).expect(403);
    });

    it('compte les SMS de la plateforme dans le quota mensuel du parent', async () => {
      const uni = await tenant('univ-quota');
      const admin = await member(uni, 'admin@exemple.test', 'ADMIN');
      await http
        .patch(`/api/v1/tenants/${uni}`)
        .set(admin)
        .send({ smsQuotaMonthly: 1000 })
        .expect(403);
      await http
        .patch(`/api/v1/tenants/${uni}`)
        .set(root)
        .send({ smsQuotaMonthly: 1 })
        .expect(200);
      const sub = (
        await http
          .post(`/api/v1/tenants/${uni}/subtenants`)
          .set(admin)
          .send({ slug: 'tp', name: 'TP' })
          .expect(201)
      ).body.id as string;

      await device(admin, sub, 'a').expect(201);
      await device(admin, uni, 'b').expect(201);
      const subKey = await ruleWithSms(admin, sub);
      const uniKey = await ruleWithSms(admin, uni);

      await breach(subKey, 'a', 9);
      await until(async () => (await smsNotes()).length === 1);
      await breach(uniKey, 'b', 9);
      await until(async () => (await smsNotes()).length === 2);
      const notes = await smsNotes();
      expect(notes[0]).toMatchObject({ ok: true, route: 'platform' });
      expect(notes[1].ok).toBe(false);
      expect(notes[1].error).toMatch(/quota SMS mensuel atteint/);

      const settings = await http
        .get(`/api/v1/tenants/${sub}/sms`)
        .set(admin)
        .expect(200);
      expect(settings.body).toMatchObject({
        mode: 'PLATFORM',
        quotaMonthly: 1,
        usedThisMonth: 1,
      });
      // Un essai respecte aussi le quota.
      await http
        .post(`/api/v1/tenants/${uni}/sms/test`)
        .set(admin)
        .send({ to: '+22901000000' })
        .expect(409);
    });
  });
});
