import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { AuditService } from './../src/audit/audit.service.js';
import { hashPassword } from './../src/auth/password.js';
import { totpCode, totpStep } from './../src/auth/totp.js';
import { configureApp } from './../src/configure-app.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { RetentionService } from './../src/retention/retention.service.js';

const PASSWORD = 'mot-de-passe-admin-123';
type Auth = Record<string, string>;

describe('Sécurité et données : OAuth2, 2FA, audit, conservation, export (e2e)', () => {
  let app: INestApplication<App>;
  let http: ReturnType<typeof request>;
  let prisma: PrismaService;
  let root: Auth;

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
  });

  beforeEach(async () => {
    delete process.env.AUTH_ADMIN_2FA;
    await prisma.$executeRawUnsafe(
      'TRUNCATE audit_logs, notifications, webhook_deliveries, webhooks, alerts, alert_rules, measurements, uplinks, devices, api_keys, memberships, users, tenants CASCADE',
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
    delete process.env.AUTH_ADMIN_2FA;
    await app.close();
  });

  async function login(email: string, password: string): Promise<Auth> {
    const res = await http
      .post('/api/v1/auth/login')
      .send({ email, password })
      .expect(200);
    return { Authorization: `Bearer ${res.body.accessToken}` };
  }

  async function tenant(slug: string) {
    return (
      await http
        .post('/api/v1/tenants')
        .set(root)
        .send({ slug, name: slug })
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

  async function device(tenantId: string, externalId: string) {
    return (
      await http
        .post(`/api/v1/tenants/${tenantId}/devices`)
        .set(root)
        .send({ name: externalId, source: 'direct', externalId })
        .expect(201)
    ).body.id as string;
  }

  describe('OAuth2 (client credentials)', () => {
    it('émet un jeton limité à son espace et à ses droits', async () => {
      const a = await tenant('espace-a');
      const b = await tenant('espace-b');
      await device(a, 'capteur-a');
      const created = await http
        .post(`/api/v1/tenants/${a}/oauth-clients`)
        .set(root)
        .send({ name: 'Tableau de bord mairie', scopes: ['read', 'ingest'] })
        .expect(201);
      const { id, clientId, clientSecret } = created.body;
      expect(clientId).toMatch(/^siotc_/);
      expect(clientSecret).toMatch(/^siots_/);
      const listed = await http
        .get(`/api/v1/tenants/${a}/oauth-clients`)
        .set(root)
        .expect(200);
      expect(listed.body[0].secretHash).toBeUndefined();

      // Identifiants en Basic, corps en application/x-www-form-urlencoded.
      const tok = await http
        .post('/api/v1/oauth/token')
        .auth(clientId, clientSecret)
        .type('form')
        .send({ grant_type: 'client_credentials' })
        .expect(200);
      expect(tok.headers['cache-control']).toBe('no-store');
      expect(tok.body).toMatchObject({
        token_type: 'Bearer',
        expires_in: 3600,
        scope: 'read ingest',
      });
      const bearer = { Authorization: `Bearer ${tok.body.access_token}` };

      await http.get(`/api/v1/tenants/${a}/devices`).set(bearer).expect(200);
      await http.get(`/api/v1/tenants/${b}/devices`).set(bearer).expect(404);
      await http
        .post('/api/v1/ingest/direct')
        .set(bearer)
        .send({ deviceId: 'capteur-a', measurements: { temperature: 21.5 } })
        .expect(202);
      // Un client ne gère rien.
      await http
        .post(`/api/v1/tenants/${a}/api-keys`)
        .set(bearer)
        .send({ name: 'Autre clé' })
        .expect(403);

      // Jeton en lecture seule (identifiants dans le corps JSON).
      const readOnly = await http
        .post('/api/v1/oauth/token')
        .send({
          grant_type: 'client_credentials',
          client_id: clientId,
          client_secret: clientSecret,
          scope: 'read',
        })
        .expect(200);
      await http
        .post('/api/v1/ingest/direct')
        .set({ Authorization: `Bearer ${readOnly.body.access_token}` })
        .send({ deviceId: 'capteur-a', measurements: { temperature: 1 } })
        .expect(403);

      // Révocation : les jetons déjà émis cessent de fonctionner.
      await http
        .delete(`/api/v1/tenants/${a}/oauth-clients/${id}`)
        .set(root)
        .expect(204);
      await http.get(`/api/v1/tenants/${a}/devices`).set(bearer).expect(401);
      const revoked = await http
        .post('/api/v1/oauth/token')
        .auth(clientId, clientSecret)
        .type('form')
        .send({ grant_type: 'client_credentials' })
        .expect(401);
      expect(revoked.body.error).toBe('invalid_client');
    });

    it('répond avec les erreurs OAuth 2.0 standard', async () => {
      const a = await tenant('espace-a');
      const { clientId, clientSecret } = (
        await http
          .post(`/api/v1/tenants/${a}/oauth-clients`)
          .set(root)
          .send({ name: 'Lecture', scopes: ['read'] })
          .expect(201)
      ).body;
      const token = (body: object) =>
        http.post('/api/v1/oauth/token').type('form').send(body);
      expect(
        (
          await token({
            client_id: clientId,
            client_secret: clientSecret,
          }).expect(400)
        ).body.error,
      ).toBe('invalid_request');
      expect(
        (await token({ grant_type: 'password' }).expect(400)).body.error,
      ).toBe('unsupported_grant_type');
      expect(
        (
          await token({
            grant_type: 'client_credentials',
            client_id: clientId,
            client_secret: 'faux',
          }).expect(401)
        ).body.error,
      ).toBe('invalid_client');
      expect(
        (
          await token({
            grant_type: 'client_credentials',
            client_id: clientId,
            client_secret: clientSecret,
            scope: 'ingest',
          }).expect(400)
        ).body.error,
      ).toBe('invalid_scope');
    });
  });

  describe('double authentification', () => {
    async function mfaStep(email: string) {
      const res = await http
        .post('/api/v1/auth/login')
        .send({ email, password: 'mot-de-passe-123' })
        .expect(200);
      return res.body.mfaToken as string;
    }

    async function enable2fa(auth: Auth) {
      const setup = await http
        .post('/api/v1/auth/2fa/setup')
        .set(auth)
        .expect(200);
      const secret = setup.body.secret as string;
      expect(setup.body.otpauthUri).toContain(`secret=${secret}`);
      // Code du pas précédent : le code courant reste libre pour la connexion.
      const enabled = await http
        .post('/api/v1/auth/2fa/enable')
        .set(auth)
        .send({ code: totpCode(secret, totpStep() - 1) })
        .expect(200);
      expect(enabled.body.recoveryCodes).toHaveLength(10);
      return { secret, recoveryCodes: enabled.body.recoveryCodes as string[] };
    }

    it('demande un code à la connexion, refuse le rejeu, accepte un code de secours une fois', async () => {
      const a = await tenant('espace-a');
      const user = await member(a, 'ops@exemple.test', 'OPERATOR');
      const { secret, recoveryCodes } = await enable2fa(user);

      const step1 = await http
        .post('/api/v1/auth/login')
        .send({ email: 'ops@exemple.test', password: 'mot-de-passe-123' })
        .expect(200);
      expect(step1.body.accessToken).toBeUndefined();
      expect(step1.body.mfaRequired).toBe(true);
      const mfaToken = step1.body.mfaToken as string;
      // Le jeton intermédiaire n'ouvre rien.
      await http
        .get('/api/v1/auth/me')
        .set({ Authorization: `Bearer ${mfaToken}` })
        .expect(401);

      await http
        .post('/api/v1/auth/login/2fa')
        .send({ mfaToken, code: '000000' })
        .expect(401);
      const code = totpCode(secret, totpStep());
      const ok = await http
        .post('/api/v1/auth/login/2fa')
        .send({ mfaToken, code })
        .expect(200);
      const auth = { Authorization: `Bearer ${ok.body.accessToken}` };
      const me = await http.get('/api/v1/auth/me').set(auth).expect(200);
      expect(me.body.mfaEnabled).toBe(true);
      // Le jeton intermédiaire ne sert qu'une fois.
      await http
        .post('/api/v1/auth/login/2fa')
        .send({ mfaToken, code: recoveryCodes[0] })
        .expect(401);

      const second = await mfaStep('ops@exemple.test');
      // Même code une seconde fois : refusé (rejeu).
      await http
        .post('/api/v1/auth/login/2fa')
        .send({ mfaToken: second, code })
        .expect(401);
      await http
        .post('/api/v1/auth/login/2fa')
        .send({ mfaToken: second, code: recoveryCodes[0] })
        .expect(200);
      await http
        .post('/api/v1/auth/login/2fa')
        .send({
          mfaToken: await mfaStep('ops@exemple.test'),
          code: recoveryCodes[0],
        })
        .expect(401);
      const status = await http.get('/api/v1/auth/2fa').set(auth).expect(200);
      expect(status.body).toMatchObject({
        enabled: true,
        recoveryCodesLeft: 9,
      });

      // Cinq erreurs : il faut se reconnecter, même avec le bon code.
      const third = await mfaStep('ops@exemple.test');
      for (let i = 0; i < 5; i++)
        await http
          .post('/api/v1/auth/login/2fa')
          .send({ mfaToken: third, code: '111111' })
          .expect(401);
      await http
        .post('/api/v1/auth/login/2fa')
        .send({ mfaToken: third, code: recoveryCodes[1] })
        .expect(401);
    });

    it('impose la double authentification aux administrateurs quand la règle est active', async () => {
      const a = await tenant('espace-a');
      const admin = await member(a, 'admin@exemple.test', 'ADMIN');
      const viewer = await member(a, 'lecteur@exemple.test', 'VIEWER');
      process.env.AUTH_ADMIN_2FA = 'required';

      const blocked = await http.get('/api/v1/tenants').set(admin).expect(403);
      expect(blocked.body.code).toBe('MFA_SETUP_REQUIRED');
      const me = await http.get('/api/v1/auth/me').set(admin).expect(200);
      expect(me.body).toMatchObject({ mfaRequired: true, mfaEnabled: false });
      await http.get('/api/v1/tenants').set(viewer).expect(200);

      const { secret } = await enable2fa(admin);
      await http.get('/api/v1/tenants').set(admin).expect(200);
      await http
        .post('/api/v1/auth/2fa/disable')
        .set(admin)
        .send({
          password: 'mot-de-passe-123',
          code: totpCode(secret, totpStep()),
        })
        .expect(403);

      // Le super-admin remet à zéro la double authentification d'un compte.
      process.env.AUTH_ADMIN_2FA = 'optional';
      const id = me.body.id as string;
      await http
        .post(`/api/v1/auth/users/${id}/2fa/reset`)
        .set(admin)
        .expect(403);
      await http
        .post(`/api/v1/auth/users/${id}/2fa/reset`)
        .set(root)
        .expect(204);
      const after = await http.get('/api/v1/auth/2fa').set(admin).expect(200);
      expect(after.body.enabled).toBe(false);
    });
  });

  describe("journal d'audit", () => {
    it('trace les actions et les connexions, visibles par les bons comptes', async () => {
      const a = await tenant('espace-a');
      const b = await tenant('espace-b');
      const adminA = await member(a, 'admin@exemple.test', 'ADMIN');
      const viewerA = await member(a, 'lecteur@exemple.test', 'VIEWER');
      const key = await http
        .post(`/api/v1/tenants/${a}/api-keys`)
        .set(adminA)
        .send({ name: 'Script' })
        .expect(201);
      const devId = await device(a, 'pompe-1');
      await http.delete(`/api/v1/devices/${devId}`).set(adminA).expect(204);
      await http
        .post(`/api/v1/tenants/${a}/members`)
        .set(viewerA)
        .send({ email: 'x@exemple.test', role: 'VIEWER' })
        .expect(403);
      await http
        .post('/api/v1/auth/login')
        .send({ email: 'admin@exemple.test', password: 'faux' })
        .expect(401);

      const log = await http
        .get(`/api/v1/tenants/${a}/audit`)
        .set(adminA)
        .expect(200);
      expect(log.body.retentionDays).toBe(365);
      const actions = log.body.items.map(
        (e: { action: string; status: number }) => `${e.action} ${e.status}`,
      );
      expect(actions).toEqual(
        expect.arrayContaining([
          'POST /tenants/:id/api-keys 201',
          'DELETE /devices/:id 204',
          'POST /tenants/:id/members 403',
        ]),
      );
      const keyEntry = log.body.items.find(
        (e: { action: string }) => e.action === 'POST /tenants/:id/api-keys',
      );
      expect(keyEntry).toMatchObject({
        actorLabel: 'admin@exemple.test',
        tenantId: a,
      });
      expect(JSON.stringify(log.body)).not.toContain(key.body.key);

      await http.get(`/api/v1/tenants/${a}/audit`).set(viewerA).expect(403);
      const logB = await http
        .get(`/api/v1/tenants/${b}/audit`)
        .set(root)
        .expect(200);
      expect(
        logB.body.items.every((e: { tenantId: string }) => e.tenantId === b),
      ).toBe(true);

      const all = await http
        .get('/api/v1/audit?action=auth.login')
        .set(root)
        .expect(200);
      expect(
        all.body.items.some(
          (e: { actorLabel: string; status: number }) =>
            e.actorLabel === 'admin@exemple.test' && e.status === 401,
        ),
      ).toBe(true);
      await http.get('/api/v1/audit').set(adminA).expect(403);

      // Pagination.
      const page = await http
        .get(`/api/v1/tenants/${a}/audit?limit=1`)
        .set(adminA)
        .expect(200);
      expect(page.body.items).toHaveLength(1);
      const next = await http
        .get(`/api/v1/tenants/${a}/audit?limit=1&before=${page.body.next}`)
        .set(adminA)
        .expect(200);
      expect(next.body.items[0].id).not.toBe(page.body.items[0].id);
    });

    it('purge les entrées de plus de 12 mois', async () => {
      const old = new Date(Date.now() - 366 * 86400_000);
      await prisma.auditLog.createMany({
        data: [
          { actorType: 'system', action: 'ancien', status: 0, at: old },
          { actorType: 'system', action: 'récent', status: 0 },
        ],
      });
      expect(await app.get(AuditService).purge()).toBe(1);
      const left = await prisma.auditLog.findMany({
        where: { actorType: 'system' },
      });
      expect(left.map((l) => l.action)).toEqual(['récent']);
    });
  });

  describe('conservation des données et export', () => {
    it('règle les durées par catégorie et purge ce qui dépasse', async () => {
      const a = await tenant('espace-a');
      const b = await tenant('espace-b');
      const viewer = await member(a, 'lecteur@exemple.test', 'VIEWER');
      const defaults = await http
        .get(`/api/v1/tenants/${a}/retention`)
        .set(viewer)
        .expect(200);
      expect(
        defaults.body.find(
          (c: { category: string }) => c.category === 'measurements',
        ),
      ).toMatchObject({ days: 730, custom: false, editable: true });

      await http
        .put(`/api/v1/tenants/${a}/retention`)
        .set(viewer)
        .send({ measurements: 60 })
        .expect(403);
      await http
        .put(`/api/v1/tenants/${a}/retention`)
        .set(root)
        .send({ measurements: 5 })
        .expect(400);
      const set = await http
        .put(`/api/v1/tenants/${a}/retention`)
        .set(root)
        .send({ measurements: 60 })
        .expect(200);
      expect(
        set.body.find(
          (c: { category: string }) => c.category === 'measurements',
        ),
      ).toMatchObject({ days: 60, custom: true });

      const da = await device(a, 'capteur-a');
      const db = await device(b, 'capteur-b');
      const day = 86400_000;
      const at = (d: number) => new Date(Date.now() - d * day);
      await prisma.measurement.createMany({
        data: [
          { deviceId: da, name: 't', valueNum: 1, time: at(90) },
          { deviceId: da, name: 't', valueNum: 2, time: at(10) },
          { deviceId: db, name: 't', valueNum: 3, time: at(90) },
        ],
      });
      const n = await app.get(RetentionService).purgeAll();
      expect(n.measurements).toBe(1);
      expect(await prisma.measurement.count({ where: { deviceId: da } })).toBe(
        1,
      );
      expect(await prisma.measurement.count({ where: { deviceId: db } })).toBe(
        1,
      );

      // Retour à la durée par défaut.
      const reset = await http
        .put(`/api/v1/tenants/${a}/retention`)
        .set(root)
        .send({ measurements: null })
        .expect(200);
      expect(
        reset.body.find(
          (c: { category: string }) => c.category === 'measurements',
        ).days,
      ).toBe(730);
    });

    it("exporte toutes les données d'un espace en JSON, sans secrets", async () => {
      const a = await tenant('espace-a');
      const b = await tenant('espace-b');
      const viewer = await member(a, 'lecteur@exemple.test', 'VIEWER');
      const da = await device(a, 'capteur-a');
      await device(b, 'capteur-b');
      await prisma.measurement.createMany({
        data: Array.from({ length: 3 }, (_, i) => ({
          deviceId: da,
          name: 'temperature',
          valueNum: 20 + i,
          time: new Date(Date.now() - i * 60_000),
        })),
      });
      const key = await http
        .post(`/api/v1/tenants/${a}/api-keys`)
        .set(root)
        .send({ name: 'Script' })
        .expect(201);
      const client = await http
        .post(`/api/v1/tenants/${a}/oauth-clients`)
        .set(root)
        .send({ name: 'Appli', scopes: ['read'] })
        .expect(201);

      await http
        .get(`/api/v1/tenants/${a}/export.json`)
        .set(viewer)
        .expect(403);
      const res = await http
        .get(`/api/v1/tenants/${a}/export.json?uplinks=true`)
        .set(root)
        .buffer(true)
        .parse((r, cb) => {
          let data = '';
          r.on('data', (c: Buffer) => (data += c.toString()));
          r.on('end', () => cb(null, data));
        })
        .expect(200);
      expect(res.headers['content-disposition']).toMatch(
        /attachment; filename="sinusiot-espace-a-\d{4}-\d{2}-\d{2}\.json"/,
      );
      const text = res.body as string;
      const doc = JSON.parse(text);
      expect(doc).toMatchObject({ format: 'sinusiot-export', version: 1 });
      expect(doc.tenant.slug).toBe('espace-a');
      expect(
        doc.devices.map((d: { externalId: string }) => d.externalId),
      ).toEqual(['capteur-a']);
      expect(doc.members.map((m: { email: string }) => m.email)).toEqual([
        'lecteur@exemple.test',
      ]);
      expect(doc.measurements).toHaveLength(3);
      expect(doc.measurements[0]).toMatchObject({
        deviceId: da,
        name: 'temperature',
      });
      expect(doc.uplinks).toEqual([]);
      expect(doc.retention.measurements).toBe(730);
      expect(doc.oauthClients[0].secretHash).toBeUndefined();
      expect(doc.apiKeys[0].keyHash).toBeUndefined();
      expect(text).not.toContain(key.body.key);
      expect(text).not.toContain(client.body.clientSecret);
      expect(text).not.toContain('passwordHash');

      const log = await http
        .get(`/api/v1/tenants/${a}/audit?action=tenant.export`)
        .set(root);
      expect(log.body.items).toHaveLength(1);
    });
  });
});
