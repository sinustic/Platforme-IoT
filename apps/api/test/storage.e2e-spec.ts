import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { hashPassword } from './../src/auth/password.js';
import { configureApp } from './../src/configure-app.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { StorageService } from './../src/storage/storage.service.js';

const PASSWORD = 'mot-de-passe-admin-123';
const DAY = 86_400_000;
/**
 * 40 jours de mesures toutes les 10 minutes, terminés il y a 10 jours : les
 * morceaux sont compressibles et le dernier tiers reste dans la fenêtre de
 * recalcul nocturne des agrégats (30 jours).
 */
const START = Math.floor(Date.now() / DAY) * DAY - 50 * DAY;
const POINTS = (40 * DAY) / 600_000;
const iso = (t: number) => new Date(t).toISOString();

describe('Stockage des séries temporelles (e2e)', () => {
  let app: INestApplication<App>;
  let http: ReturnType<typeof request>;
  let prisma: PrismaService;
  let root: Record<string, string>;
  let deviceId: string;
  let apiKey: Record<string, string>;

  beforeAll(async () => {
    process.env.STORAGE_RETENTION_UPLINKS_DAYS = '90';
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    configureApp(app);
    await app.init();
    http = request(app.getHttpServer());
    prisma = app.get(PrismaService);

    await prisma.$executeRawUnsafe(
      'TRUNCATE measurements, uplinks, unknown_devices, devices, device_profiles, projects, api_keys, mqtt_credentials, memberships, users, tenants CASCADE',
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
    const tenant = await http
      .post('/api/v1/tenants')
      .set(root)
      .send({ slug: 'charge', name: 'Charge' })
      .expect(201);
    const dev = await http
      .post(`/api/v1/tenants/${tenant.body.id}/devices`)
      .set(root)
      .send({ name: 'capteur', source: 'direct', externalId: 'capteur-1' })
      .expect(201);
    deviceId = dev.body.id;
    const key = await http
      .post(`/api/v1/tenants/${tenant.body.id}/api-keys`)
      .set(root)
      .send({ name: 'charge' })
      .expect(201);
    apiKey = { 'X-API-Key': key.body.key };

    // Température : 20 + i mod 10 ; état : texte, pour la dernière valeur.
    await prisma.$executeRaw`
      INSERT INTO measurements (time, device_id, name, value_num)
      SELECT to_timestamp(${START / 1000} + i * 600), ${deviceId}::uuid, 'temperature', 20 + i % 10
      FROM generate_series(0, ${POINTS - 1}) i
    `;
    await prisma.$executeRaw`
      INSERT INTO measurements (time, device_id, name, value_text)
      VALUES (to_timestamp(${START / 1000}), ${deviceId}::uuid, 'etat', 'ok')
    `;
    // Comme le feraient les politiques de TimescaleDB (et remise à zéro des
    // agrégats d'une exécution précédente).
    for (const view of ['measurements_hourly', 'measurements_daily']) {
      await prisma.$executeRawUnsafe(
        `CALL refresh_continuous_aggregate('${view}', NULL, NULL)`,
      );
    }
  });

  afterAll(async () => {
    // Remet la base sans plafond de conservation pour les autres tests.
    await app.get(StorageService).applyRetention('uplinks', 0);
    delete process.env.METRICS_TOKEN;
    delete process.env.STORAGE_RETENTION_UPLINKS_DAYS;
    await app.close();
  });

  async function series(from: number, to: number) {
    const res = await http
      .get(`/api/v1/devices/${deviceId}/measurements/series`)
      .query({ name: 'temperature', from: iso(from), to: iso(to) })
      .set(root)
      .expect(200);
    return res.body as {
      source: string;
      bucketSeconds: number;
      points: Array<{ avg: number; min: number; max: number; count: number }>;
    };
  }

  function check(body: Awaited<ReturnType<typeof series>>, total: number) {
    expect(body.points.reduce((n, p) => n + p.count, 0)).toBe(total);
    expect(Math.min(...body.points.map((p) => p.min))).toBe(20);
    expect(Math.max(...body.points.map((p) => p.max))).toBe(29);
  }

  it('lit l’agrégat horaire sur un mois et l’agrégat journalier sur l’année', async () => {
    const month = await series(START, START + 30 * DAY);
    expect(month.source).toBe('hourly');
    expect(month.bucketSeconds).toBe(10800);
    check(month, 30 * 144);
    // Chaque tranche de 3 h contient 18 mesures dont la moyenne vaut 24,5 ou 24,4…
    expect(month.points[0]).toMatchObject({ count: 18 });

    const year = await series(START, START + 364 * DAY);
    expect(year.source).toBe('daily');
    check(year, POINTS);
    const avg = year.points.reduce((s, p) => s + p.avg * p.count, 0) / POINTS;
    expect(avg).toBeCloseTo(24.5, 5);

    const hours = await series(START, START + 4 * 3_600_000);
    expect(hours.source).toBe('raw');
  });

  it('donne le même résultat après matérialisation des agrégats et compression', async () => {
    const before = await series(START, START + 364 * DAY);
    await prisma.$executeRawUnsafe(
      "SELECT compress_chunk(c, if_not_compressed => true) FROM show_chunks('measurements', older_than => INTERVAL '7 days') c",
    );
    const after = await series(START, START + 364 * DAY);
    expect(after).toEqual(before);

    const latest = await http
      .get(`/api/v1/devices/${deviceId}/measurements/latest`)
      .set(root)
      .expect(200);
    expect(latest.body).toEqual([
      { name: 'etat', time: iso(START), value: 'ok' },
      {
        name: 'temperature',
        time: iso(START + (POINTS - 1) * 600_000),
        value: 20 + ((POINTS - 1) % 10),
      },
    ]);
  });

  it('accepte une mesure tardive, l’intègre aux agrégats la nuit et élimine un doublon compressé', async () => {
    const late = START + 25 * DAY + 5 * 60_000;
    const message = {
      messageId: 'tardif-1',
      deviceId: 'capteur-1',
      timestamp: iso(late),
      measurements: { temperature: 99 },
    };
    await http
      .post('/api/v1/ingest/direct')
      .set(apiKey)
      .send(message)
      .expect(202);
    await prisma.$executeRawUnsafe(
      "SELECT compress_chunk(c, if_not_compressed => true) FROM show_chunks('uplinks', older_than => INTERVAL '7 days') c",
    );
    const again = await http
      .post('/api/v1/ingest/direct')
      .set(apiKey)
      .send(message)
      .expect(202);
    expect(again.body.result).toMatchObject({ stored: true, duplicate: true });
    const rows = await prisma.measurement.count({
      where: { deviceId, name: 'temperature', valueNum: 99 },
    });
    expect(rows).toBe(1);

    // Sous le seuil déjà matérialisé : visible après le recalcul nocturne.
    await app.get(StorageService).refreshLateData();
    const month = await series(START, START + 30 * DAY);
    expect(Math.max(...month.points.map((p) => p.max))).toBe(99);
    expect(month.points.reduce((n, p) => n + p.count, 0)).toBe(30 * 144 + 1);
  });

  it('expose l’état du stockage aux opérateurs', async () => {
    const res = await http.get('/api/v1/storage').set(root).expect(200);
    const byName = Object.fromEntries(
      res.body.tables.map((t: { table: string }) => [t.table, t]),
    );
    expect(byName.uplinks.retentionDays).toBe(90);
    expect(byName.measurements.retentionDays).toBeNull();
    expect(byName.measurements.chunks.compressed).toBeGreaterThan(0);
    expect(byName.measurements.compressionRatio).toBeGreaterThan(1);
    const kinds = res.body.jobs.map((j: { kind: string }) => j.kind);
    expect(kinds).toEqual(
      expect.arrayContaining([
        'policy_compression',
        'policy_refresh_continuous_aggregate',
        'policy_retention',
      ]),
    );
  });

  it('publie les indicateurs Prometheus, protégés par jeton si configuré', async () => {
    const res = await http.get('/api/v1/metrics').expect(200);
    expect(res.text).toMatch(
      /sinusiot_ingest_messages_total\{protocol="http",outcome="duplicate",service="sinusiot-api"\} 1/,
    );
    expect(res.text).toMatch(/sinusiot_storage_bytes\{table="measurements"/);
    expect(res.text).toMatch(/sinusiot_http_request_duration_seconds_bucket/);

    process.env.METRICS_TOKEN = 'jeton-prometheus';
    await http.get('/api/v1/metrics').expect(404);
    await http
      .get('/api/v1/metrics')
      .set('Authorization', 'Bearer jeton-prometheus')
      .expect(200);
  });
});
