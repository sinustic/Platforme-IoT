import { readFileSync } from 'node:fs';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/configure-app.js';

const chirpstackUp = JSON.parse(
  readFileSync(
    new URL(
      '../../../packages/message-model/test/fixtures/chirpstack-up.json',
      import.meta.url,
    ),
    'utf8',
  ),
);

describe('API SinusIoT (e2e)', () => {
  let app: INestApplication<App>;

  beforeEach(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    configureApp(app);
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('GET /api/v1/health', () => {
    return request(app.getHttpServer())
      .get('/api/v1/health')
      .expect(200)
      .expect({ status: 'ok', service: 'sinusiot-api', version: '0.1.0' });
  });

  it('POST /api/v1/ingest/chirpstack?event=up normalise la trame', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/ingest/chirpstack?event=up')
      .send(chirpstackUp)
      .expect(202);
    expect(res.body.accepted).toBe(true);
    expect(res.body.message.device).toEqual({
      source: 'chirpstack',
      externalId: 'a84041000181c2e1',
    });
    expect(res.body.message.measurements).toContainEqual({
      name: 'temperature',
      value: 4.6,
    });
    expect(res.body.message.transport.protocol).toBe('lorawan');
  });

  it('ignore les événements ChirpStack autres que up', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/ingest/chirpstack?event=join')
      .send({})
      .expect(202);
    expect(res.body.accepted).toBe(false);
  });

  it('POST /api/v1/ingest/direct accepte un objet cellulaire', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/ingest/direct')
      .send({ deviceId: 'nexus-0042', measurements: { water_level: 2.85 } })
      .expect(202);
    expect(res.body.message.transport).toEqual({ protocol: 'http' });
  });

  it('répond 400 sur une charge invalide', () => {
    return request(app.getHttpServer())
      .post('/api/v1/ingest/direct')
      .send({ measurements: { t: 1 } })
      .expect(400);
  });
});
