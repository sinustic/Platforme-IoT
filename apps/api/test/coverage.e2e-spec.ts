import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { hashPassword } from './../src/auth/password.js';
import { configureApp } from './../src/configure-app.js';
import { cellOf } from './../src/coverage/grid.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

const PASSWORD = 'mot-de-passe-admin-123';
const GW1 = '0016c001f1500001';
const GW2 = '0016c001f1500002';

describe('Carte de couverture (e2e)', () => {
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

  afterAll(() => app.close());

  async function login(email: string, password: string) {
    const res = await http
      .post('/api/v1/auth/login')
      .send({ email, password })
      .expect(200);
    return { Authorization: `Bearer ${res.body.accessToken}` };
  }

  let alpha: string;
  let beta: string;
  let mapper: string;

  beforeEach(async () => {
    await prisma.$executeRawUnsafe(
      'TRUNCATE gateways, gateway_incidents, measurements, uplinks, devices, memberships, users, tenants CASCADE',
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
    alpha = (
      await prisma.tenant.create({ data: { slug: 'alpha', name: 'Alpha' } })
    ).id;
    beta = (
      await prisma.tenant.create({ data: { slug: 'beta', name: 'Beta' } })
    ).id;
    await prisma.gateway.create({
      data: {
        id: GW1,
        name: 'Cotonou Ganhi',
        latitude: 6.3654,
        longitude: 2.4183,
      },
    });

    mapper = (
      await prisma.device.create({
        data: {
          tenantId: alpha,
          name: 'Mappeur',
          source: 'chirpstack',
          externalId: 'm1',
        },
      })
    ).id;
    const fixed = (
      await prisma.device.create({
        data: {
          tenantId: alpha,
          name: 'Sonde',
          source: 'chirpstack',
          externalId: 's1',
        },
      })
    ).id;
    const other = (
      await prisma.device.create({
        data: {
          tenantId: beta,
          name: 'Traceur',
          source: 'chirpstack',
          externalId: 't1',
        },
      })
    ).id;

    const now = Date.now();
    let n = 0;
    const frame = async (
      deviceId: string,
      minutesAgo: number,
      position: Record<string, number> | null,
      gateways: Array<{ gatewayId: string; rssi: number; snr: number }>,
    ) => {
      const time = new Date(now - minutesAgo * 60_000);
      await prisma.uplink.create({
        data: {
          time,
          messageId: `msg-${n++}`,
          deviceId,
          receivedAt: time,
          protocol: 'lorawan',
          transport: {
            protocol: 'lorawan',
            devEui: 'x',
            spreadingFactor: 9,
            frequencyHz: 868100000,
            gateways,
          },
        },
      });
      const values = { ...position, battery: 3.6 };
      await prisma.measurement.createMany({
        data: Object.entries(values).map(([name, valueNum]) => ({
          time,
          deviceId,
          name,
          valueNum,
        })),
      });
    };

    // Deux trames dans la même maille (à ~15 m), entendues par une ou deux passerelles.
    await frame(mapper, 5, { latitude: 6.3654, longitude: 2.4183 }, [
      { gatewayId: GW1, rssi: -80, snr: 9 },
      { gatewayId: GW2, rssi: -110, snr: -3 },
    ]);
    await frame(mapper, 4, { latitude: 6.3655, longitude: 2.4184 }, [
      { gatewayId: GW1, rssi: -90, snr: 5 },
    ]);
    // Une autre maille, ~2 km plus loin ; noms de grandeurs préfixés.
    await frame(mapper, 3, { 'gps.lat': 6.38, 'gps.lon': 2.43 }, [
      { gatewayId: GW2.toUpperCase(), rssi: -118, snr: -12 },
    ]);
    // Pas encore de signal GPS : ignorée.
    await frame(mapper, 2, { latitude: 0, longitude: 0 }, [
      { gatewayId: GW1, rssi: -70, snr: 10 },
    ]);
    // Objet sans position : ignoré.
    await frame(fixed, 2, null, [{ gatewayId: GW1, rssi: -60, snr: 10 }]);
    // Trop ancienne pour 30 jours.
    await frame(mapper, 60 * 24 * 40, { latitude: 6.5, longitude: 2.6 }, [
      { gatewayId: GW1, rssi: -100, snr: 0 },
    ]);
    // Traceur d'un autre espace.
    await frame(other, 1, { latitude: 6.45, longitude: 2.35 }, [
      { gatewayId: GW1, rssi: -105, snr: -1 },
    ]);
  });

  it('regroupe les trames géolocalisées par maille pour l’opérateur du réseau', async () => {
    const res = (
      await http.get('/api/v1/network/coverage').set(root).expect(200)
    ).body;
    expect(res.period).toBe('30d');
    expect(res.cellSizeM).toBe(250);
    expect(res.summary).toMatchObject({
      samples: 4,
      cells: 3,
      mappers: 2,
      gateways: 2,
      truncated: false,
    });

    const home = cellOf(6.3654, 2.4183, 250);
    const cell = res.cells.find(
      (c: { row: number; col: number }) =>
        c.row === home.row && c.col === home.col,
    );
    expect(cell).toMatchObject({
      samples: 2,
      gateways: 2,
      bestGateway: GW1,
      // Meilleure réception de chaque trame : -80 et -90.
      rssi: { best: -80, median: -85 },
      snr: { best: 9, median: 7 },
    });
    expect(cell.bounds.south).toBeLessThanOrEqual(6.3654);
    expect(cell.bounds.north).toBeGreaterThan(6.3654);

    // Passerelle sans fiche : EUI seul, en minuscules.
    expect(res.gateways).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: GW1,
          name: 'Cotonou Ganhi',
          latitude: 6.3654,
        }),
        expect.objectContaining({ id: GW2, name: null, samples: 2 }),
      ]),
    );
    expect(res.mappers.map((m: { name: string }) => m.name).sort()).toEqual([
      'Mappeur',
      'Traceur',
    ]);
  });

  it('filtre par période, mappeur, passerelle et taille de maille', async () => {
    const q = async (qs: string) =>
      (await http.get(`/api/v1/network/coverage?${qs}`).set(root).expect(200))
        .body;
    expect((await q('period=90d')).summary.samples).toBe(5);
    expect((await q(`deviceId=${mapper}`)).summary).toMatchObject({
      samples: 3,
      mappers: 1,
    });
    const gw2 = await q(`gatewayId=${GW2.toUpperCase()}`);
    expect(gw2.summary).toMatchObject({ samples: 2, cells: 2, gateways: 1 });
    // Mailles de 1 km : les deux premières zones restent séparées (~1,7 km d'écart).
    expect((await q('cell=1000')).summary.cells).toBe(3);
    expect((await q('cell=1000')).summary.areaKm2).toBe(3);

    await http.get('/api/v1/network/coverage?cell=300').set(root).expect(400);
    await http.get('/api/v1/network/coverage?period=1an').set(root).expect(400);
    await http
      .get('/api/v1/network/coverage?gatewayId=zz')
      .set(root)
      .expect(400);
  });

  it('montre à un espace la couverture vue par ses seuls objets', async () => {
    await http
      .post(`/api/v1/tenants/${alpha}/members`)
      .set(root)
      .send({
        email: 'lecteur@exemple.test',
        role: 'VIEWER',
        name: 'Lecteur',
        password: 'mot-de-passe-123',
      })
      .expect(201);
    const viewer = await login('lecteur@exemple.test', 'mot-de-passe-123');

    const res = (
      await http
        .get(`/api/v1/tenants/${alpha}/coverage`)
        .set(viewer)
        .expect(200)
    ).body;
    expect(res.summary).toMatchObject({ samples: 3, mappers: 1 });
    expect(res.mappers[0]).toMatchObject({
      name: 'Mappeur',
      tenantName: 'Alpha',
    });

    await http.get(`/api/v1/tenants/${beta}/coverage`).set(viewer).expect(404);
    await http.get('/api/v1/network/coverage').set(viewer).expect(403);
  });

  it('exporte les points en CSV et les mailles en GeoJSON', async () => {
    const csv = await http
      .get(`/api/v1/network/coverage/points.csv?deviceId=${mapper}`)
      .set(root)
      .expect(200);
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    const lines = csv.text.trim().split('\r\n');
    expect(lines[0]).toBe(
      'time,device_id,device_name,latitude,longitude,gateway_id,gateway_name,rssi,snr,spreading_factor,frequency_hz',
    );
    // Une ligne par réception : 2 + 1 + 1.
    expect(lines).toHaveLength(5);
    expect(lines[1]).toContain(
      ',Mappeur,6.3654,2.4183,0016c001f1500001,Cotonou Ganhi,-80,9,9,868100000',
    );

    const fr = await http
      .get(`/api/v1/tenants/${alpha}/coverage/points.csv?sep=semicolon`)
      .set(root)
      .expect(200);
    expect(fr.text).toContain(';6,3654;2,4183;');

    const geo = await http
      .get('/api/v1/network/coverage/cells.geojson')
      .set(root)
      .expect(200);
    expect(geo.headers['content-type']).toMatch(/application\/geo\+json/);
    const body = JSON.parse(geo.text);
    expect(body.type).toBe('FeatureCollection');
    expect(body.features).toHaveLength(3);
    const f = body.features[0];
    expect(f.geometry.type).toBe('Polygon');
    expect(f.geometry.coordinates[0]).toHaveLength(5);
    expect(f.properties).toHaveProperty('rssi_median');
  });
});
