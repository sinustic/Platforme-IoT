import { Test } from '@nestjs/testing';
import { HealthController } from './health.controller.js';

describe('HealthController', () => {
  it("renvoie l'état et la version", async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [HealthController],
    }).compile();
    const controller = moduleRef.get(HealthController);
    expect(controller.show()).toEqual({
      status: 'ok',
      service: 'sinusiot-api',
      version: '0.1.0',
    });
  });
});
