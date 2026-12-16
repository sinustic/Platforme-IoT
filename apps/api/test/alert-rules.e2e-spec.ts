import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AlertsService } from './../src/alerts/alerts.service.js';
import { AppModule } from './../src/app.module.js';
import { hashPassword } from './../src/auth/password.js';
import { configureApp } from './../src/configure-app.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

const PASSWORD = 'mot-de-passe-admin-123';
const MIN = 60_000;

/** Règles enrichies : plage, vitesse, durée, hystérésis, états, relances, essai daté. */
describe('Règles d’alerte enrichies (e2e)', () => {
  let app: INestApplication<App>;
  let http: ReturnType<typeof request>;
  let prisma: PrismaService;
  let alerts: AlertsService;
  let root: Record<string, string>;
  let t: string;
  let key: Record<string, string>;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    configureApp(app);
    await app.init();
    http = request(app.getHttpServer());
    prisma = app.get(PrismaService);
    alerts = app.get(AlertsService);
  });

  beforeEach(async () => {
    await prisma.$executeRawUnsafe(
      'TRUNCATE notifications, alert_conditions, alerts, alert_rules, measurements, uplinks, devices, api_keys, memberships, users, tenants CASCADE',
    );
    await prisma.user.create({
      data: {
        email: 'root@exemple.test',
        name: 'Root',
        isSuperAdmin: true,
        passwordHash: await hashPassword(PASSWORD),
      },
    });
    const login = await http
      .post('/api/v1/auth/login')
      .send({ email: 'root@exemple.test', password: PASSWORD })
      .expect(200);
    root = { Authorization: `Bearer ${login.body.accessToken}` };
    t = (
      await http
        .post('/api/v1/tenants')
        .set(root)
        .send({ slug: 'veille', name: 'Veille' })
        .expect(201)
    ).body.id;
    const k = await http
      .post(`/api/v1/tenants/${t}/api-keys`)
      .set(root)
      .send({ name: 'capteurs' })
      .expect(201);
    key = { 'X-API-Key': k.body.key };
  });

  afterAll(async () => {
    await app.close();
  });

  async function device(externalId: string) {
    await http
      .post(`/api/v1/tenants/${t}/devices`)
      .set(root)
      .send({ name: externalId, source: 'direct', externalId })
      .expect(201);
  }

  const rule = (body: object) =>
    http.post(`/api/v1/tenants/${t}/alert-rules`).set(root).send(body);

  const send = (
    deviceId: string,
    measurements: Record<string, unknown>,
    at?: Date,
  ) =>
    http
      .post('/api/v1/ingest/direct')
      .set(key)
      .send({ deviceId, measurements, timestamp: at?.toISOString() })
      .expect(202);

  const active = async () =>
    (await http.get(`/api/v1/tenants/${t}/alerts`).set(root).expect(200))
      .body as Array<{ id: string; message: string; status: string }>;

  async function notifications(alertId: string, count: number) {
    for (let i = 0; ; i++) {
      const res = await http.get(`/api/v1/alerts/${alertId}`).set(root);
      if (res.body.notifications.length >= count || i > 50)
        return res.body.notifications as Array<{
          event: string;
          to: string;
        }>;
      await new Promise((r) => setTimeout(r, 50));
    }
  }

  it('prévient d’une crue par la vitesse de montée, puis relance et escalade', async () => {
    await device('limni-1');
    await rule({
      name: 'Crue',
      kind: 'RATE',
      severity: 'CRITICAL',
      measurement: 'niveau_cm',
      operator: 'gt',
      threshold: 20,
      windowMinutes: 60,
      smsTo: ['+2290100000001'],
      repeatMinutes: 15,
      maxRepeats: 2,
      escalateSmsTo: ['+2290100000002'],
    }).expect(201);

    const now = Date.now();
    await send('limni-1', { niveau_cm: 100 }, new Date(now - 125 * MIN));
    await send('limni-1', { niveau_cm: 110 }, new Date(now - 95 * MIN));
    expect(await active()).toEqual([]);
    await send('limni-1', { niveau_cm: 135 }, new Date(now - 65 * MIN));
    const [alert] = await active();
    expect(alert.message).toBe(
      '[SinusIoT] Critique : limni-1, niveau_cm monte de 35/h sur 1 h (seuil > 20/h, Crue).',
    );
    await notifications(alert.id, 1);

    // Personne ne prend l'alerte en charge : relance toutes les 15 min, 2 fois au plus.
    expect(await alerts.followUp(new Date(now + 10 * MIN))).toEqual({
      opened: 0,
      reminded: 0,
    });
    expect((await alerts.followUp(new Date(now + 16 * MIN))).reminded).toBe(1);
    expect((await alerts.followUp(new Date(now + 20 * MIN))).reminded).toBe(0);
    expect((await alerts.followUp(new Date(now + 32 * MIN))).reminded).toBe(1);
    expect((await alerts.followUp(new Date(now + 90 * MIN))).reminded).toBe(0);
    const sent = await notifications(alert.id, 5);
    expect(sent.map((n) => `${n.event} ${n.to}`).sort()).toEqual([
      'opened +2290100000001',
      'reminder +2290100000001',
      'reminder +2290100000001',
      'reminder +2290100000002',
      'reminder +2290100000002',
    ]);
    const detail = await prisma.alert.findUniqueOrThrow({
      where: { id: alert.id },
    });
    expect(detail.reminderCount).toBe(2);

    // La montée ralentit (5 cm en 45 min) : fin d'alerte.
    await send('limni-1', { niveau_cm: 140 }, new Date(now - 20 * MIN));
    expect(await active()).toEqual([]);
  });

  it('attend que la sortie de plage dure, ignore les oscillations et ne relance pas une alerte prise en charge', async () => {
    await device('frigo-vaccins');
    await rule({
      name: 'Chaîne du froid',
      kind: 'THRESHOLD',
      measurement: 'temperature',
      operator: 'outside',
      threshold: 2,
      thresholdHigh: 8,
      durationMinutes: 30,
      hysteresis: 0.5,
      repeatMinutes: 10,
    }).expect(201);

    const now = Date.now();
    await send('frigo-vaccins', { temperature: 9 }, new Date(now - 40 * MIN));
    // Retour dans la marge : la condition est interrompue, le compte repart.
    await send('frigo-vaccins', { temperature: 7.8 }, new Date(now - 20 * MIN));
    await send('frigo-vaccins', { temperature: 9.2 }, new Date(now - 10 * MIN));
    expect(await alerts.followUp(new Date(now))).toEqual({
      opened: 0,
      reminded: 0,
    });
    expect(await active()).toEqual([]);

    // Sans nouveau message, la condition tient depuis 35 min : l'alerte s'ouvre.
    expect((await alerts.followUp(new Date(now + 25 * MIN))).opened).toBe(1);
    const [alert] = await active();
    expect(alert.message).toBe(
      '[SinusIoT] Attention : frigo-vaccins, temperature = 9,2 depuis 35 min (plage 2 à 8, Chaîne du froid).',
    );
    await http
      .post(`/api/v1/tenants/${t}/members`)
      .set(root)
      .send({
        email: 'astreinte@exemple.test',
        role: 'OPERATOR',
        name: 'Astreinte',
        password: 'mot-de-passe-123',
      })
      .expect(201);
    const login = await http
      .post('/api/v1/auth/login')
      .send({ email: 'astreinte@exemple.test', password: 'mot-de-passe-123' })
      .expect(200);
    await http
      .post(`/api/v1/alerts/${alert.id}/acknowledge`)
      .set({ Authorization: `Bearer ${login.body.accessToken}` })
      .expect(200);
    // Prise en charge : plus de relance.
    expect((await alerts.followUp(new Date(now + 90 * MIN))).reminded).toBe(0);

    // 7,8 °C est dans la marge (fin d'alerte seulement entre 2,5 et 7,5 °C).
    await send('frigo-vaccins', { temperature: 7.8 });
    expect(await active()).toHaveLength(1);
    await send('frigo-vaccins', { temperature: 6.9 });
    expect(await active()).toEqual([]);
  });

  it('suit des états allumé/éteint et texte, valide les règles et envoie un essai daté', async () => {
    await device('detecteur-3');
    const feu = await rule({
      name: 'Départ de feu',
      kind: 'STATE',
      severity: 'CRITICAL',
      measurement: 'fumee',
      stateValue: 'allumé',
      smsTo: ['+2290100000003'],
      emailTo: ['veille@exemple.test'],
    }).expect(201);
    await rule({
      name: 'Porte',
      kind: 'STATE',
      measurement: 'porte',
      stateValue: 'Ouverte',
    }).expect(201);

    await send('detecteur-3', { fumee: false, porte: 'fermée' });
    expect(await active()).toEqual([]);
    await send('detecteur-3', { fumee: true, porte: 'OUVERTE' });
    const messages = (await active()).map((a) => a.message).sort();
    expect(messages).toEqual([
      '[SinusIoT] Attention : detecteur-3, porte = ouverte (Porte).',
      '[SinusIoT] Critique : detecteur-3, fumee = allumé (Départ de feu).',
    ]);
    await send('detecteur-3', { fumee: 'off', porte: 'fermée' });
    expect(await active()).toEqual([]);

    // Validation.
    await rule({
      name: 'Plage incomplète',
      kind: 'THRESHOLD',
      measurement: 'temperature',
      operator: 'outside',
      threshold: 2,
    }).expect(400);
    await rule({
      name: 'Plage inversée',
      kind: 'THRESHOLD',
      measurement: 'temperature',
      operator: 'between',
      threshold: 8,
      thresholdHigh: 2,
    }).expect(400);
    await rule({
      name: 'Vitesse en plage',
      kind: 'RATE',
      measurement: 'niveau',
      operator: 'outside',
      threshold: 1,
      thresholdHigh: 2,
      windowMinutes: 60,
    }).expect(400);
    await rule({
      name: 'Sans état',
      kind: 'STATE',
      measurement: 'fumee',
    }).expect(400);

    // Essai daté : chaque destinataire reçoit un message, tracé et compté.
    const res = await http
      .post(`/api/v1/alert-rules/${feu.body.id}/test`)
      .set(root)
      .expect(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.text).toMatch(
      /^\[SinusIoT\] Essai de la règle « Départ de feu », envoyé le \d\d\/\d\d\/\d{4} à \d\d:\d\d\. Aucune action requise\.$/,
    );
    expect(res.body.results).toHaveLength(2);
    const saved = await prisma.alertRule.findUniqueOrThrow({
      where: { id: feu.body.id },
    });
    expect(saved.lastTestOk).toBe(true);
    expect(saved.lastTestAt).not.toBeNull();
    expect(
      await prisma.notification.count({
        where: { ruleId: feu.body.id, event: 'test' },
      }),
    ).toBe(2);

    const silent = await rule({
      name: 'Sans destinataire',
      kind: 'SILENCE',
      silenceMinutes: 60,
    }).expect(201);
    await http
      .post(`/api/v1/alert-rules/${silent.body.id}/test`)
      .set(root)
      .expect(400);
  });
});
