import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { MqttIngestService } from './mqtt-ingest.service.js';
import type { IngestService } from '../ingest/ingest.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { MqttClientService } from './mqtt-client.service.js';
import type { DownlinkEvents } from '../ingest/downlink-events.js';

describe('MqttIngestService.handle', () => {
  const ingest = {
    fromChirpstack: vi.fn().mockResolvedValue({}),
    fromDirect: vi.fn().mockResolvedValue({}),
    fromLns: vi.fn().mockResolvedValue({}),
  };
  const prisma = {
    tenant: {
      findUnique: vi.fn(({ where }: { where: { slug: string } }) =>
        Promise.resolve(where.slug === 'alpha' ? { id: 't-alpha' } : null),
      ),
    },
  };
  const downlinks = { emit: vi.fn().mockResolvedValue(true) };
  let service: MqttIngestService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new MqttIngestService(
      ingest as unknown as IngestService,
      prisma as unknown as PrismaService,
      {} as MqttClientService,
      downlinks as unknown as DownlinkEvents,
    );
    service.retryDelays = [1, 1];
  });

  it('confie un envoi direct avec le deviceId du topic et le locataire du slug', async () => {
    await service.handle(
      'sinusiot/alpha/up/pompe-1',
      Buffer.from('{"measurements":{"debit":3}}'),
    );
    expect(ingest.fromDirect).toHaveBeenCalledWith(
      { deviceId: 'pompe-1', measurements: { debit: 3 } },
      'mqtt',
      { tenantId: 't-alpha' },
    );
  });

  it('passe les événements d’ordres au module des ordres', async () => {
    await service.handle(
      'application/a1/device/a84041000181c2e1/event/txack',
      Buffer.from('{"queueItemId":"q1"}'),
    );
    expect(downlinks.emit).toHaveBeenCalledWith({
      kind: 'chirpstack',
      event: 'txack',
      body: { queueItemId: 'q1' },
    });
    await service.handle(
      'sinusiot/alpha/ack/pompe-1',
      Buffer.from('{"id":"c1","ok":true}'),
    );
    expect(downlinks.emit).toHaveBeenLastCalledWith({
      kind: 'direct-ack',
      tenantId: 't-alpha',
      deviceId: 'pompe-1',
      body: { id: 'c1', ok: true },
    });
    expect(ingest.fromChirpstack).not.toHaveBeenCalled();
  });

  it('confie une trame LoRaWAN au format standard au connecteur des serveurs tiers', async () => {
    const frame = { devEui: 'a84041000181c2e1', object: { t: 21 } };
    await service.handle(
      'sinusiot/alpha/up/a84041000181c2e1',
      Buffer.from(JSON.stringify(frame)),
    );
    expect(ingest.fromLns).toHaveBeenCalledWith(frame, { tenantId: 't-alpha' });
    expect(ingest.fromDirect).not.toHaveBeenCalled();
  });

  it('ignore un locataire inconnu', async () => {
    await service.handle(
      'sinusiot/inconnu/up/p',
      Buffer.from('{"measurements":{"a":1}}'),
    );
    expect(ingest.fromDirect).not.toHaveBeenCalled();
  });

  it('confie un événement ChirpStack au connecteur ChirpStack', async () => {
    await service.handle(
      'application/a/device/b/event/up',
      Buffer.from('{"x":1}'),
    );
    expect(ingest.fromChirpstack).toHaveBeenCalledWith({ x: 1 });
  });

  it('ignore un JSON illisible sans lever', async () => {
    await expect(
      service.handle('sinusiot/alpha/up/p', Buffer.from('pas du json')),
    ).resolves.toBeUndefined();
    expect(ingest.fromDirect).not.toHaveBeenCalled();
  });

  it('réessaie quand le stockage échoue, puis réussit', async () => {
    ingest.fromChirpstack
      .mockRejectedValueOnce(new Error('base indisponible'))
      .mockResolvedValueOnce({});
    await service.handle('application/a/device/b/event/up', Buffer.from('{}'));
    expect(ingest.fromChirpstack).toHaveBeenCalledTimes(2);
  });

  it('abandonne après les essais prévus sans lever', async () => {
    ingest.fromChirpstack.mockRejectedValue(new Error('base indisponible'));
    await expect(
      service.handle('application/a/device/b/event/up', Buffer.from('{}')),
    ).resolves.toBeUndefined();
    expect(ingest.fromChirpstack).toHaveBeenCalledTimes(3);
    ingest.fromChirpstack.mockResolvedValue({});
  });

  it('ne réessaie pas un message refusé', async () => {
    ingest.fromDirect.mockRejectedValueOnce(new ForbiddenException());
    await service.handle(
      'sinusiot/alpha/up/p',
      Buffer.from('{"measurements":{"a":1}}'),
    );
    ingest.fromChirpstack.mockRejectedValueOnce(new BadRequestException());
    await service.handle('application/a/device/b/event/up', Buffer.from('{}'));
    expect(ingest.fromDirect).toHaveBeenCalledTimes(1);
    expect(ingest.fromChirpstack).toHaveBeenCalledTimes(1);
  });
});
