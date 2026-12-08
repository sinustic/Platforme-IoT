import { HealthController } from './health.controller.js';
import type { PrismaService } from '../prisma/prisma.service.js';

const res = () => ({ status: vi.fn() }) as never;

describe('HealthController', () => {
  it('renvoie ok quand la base répond', async () => {
    const prisma = {
      $queryRaw: vi.fn().mockResolvedValue([1]),
    } as unknown as PrismaService;
    const out = await new HealthController(prisma).show(res());
    expect(out).toMatchObject({
      status: 'ok',
      database: 'up',
      service: 'sinusiot-api',
    });
  });

  it('renvoie 503 et degraded quand la base ne répond pas', async () => {
    const prisma = {
      $queryRaw: vi.fn().mockRejectedValue(new Error('down')),
    } as unknown as PrismaService;
    const r = { status: vi.fn() };
    const out = await new HealthController(prisma).show(r as never);
    expect(out).toMatchObject({ status: 'degraded', database: 'down' });
    expect(r.status).toHaveBeenCalledWith(503);
  });
});
