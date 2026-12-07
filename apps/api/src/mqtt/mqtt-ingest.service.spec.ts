import { MqttIngestService } from './mqtt-ingest.service.js';
import type { IngestService } from '../ingest/ingest.service.js';

describe('MqttIngestService.handle', () => {
  const ingest = {
    fromChirpstack: vi.fn().mockResolvedValue({}),
    fromDirect: vi.fn().mockResolvedValue({}),
  } as unknown as IngestService;
  const service = new MqttIngestService(ingest);

  beforeEach(() => vi.clearAllMocks());

  it('confie un envoi direct avec le deviceId du topic', async () => {
    await service.handle('sinusiot/up/pompe-1', Buffer.from('{"measurements":{"debit":3}}'));
    expect(ingest.fromDirect).toHaveBeenCalledWith(
      { deviceId: 'pompe-1', measurements: { debit: 3 } },
      'mqtt',
    );
  });

  it('confie un événement ChirpStack au connecteur ChirpStack', async () => {
    await service.handle('application/a/device/b/event/up', Buffer.from('{"x":1}'));
    expect(ingest.fromChirpstack).toHaveBeenCalledWith({ x: 1 });
  });

  it('ignore un JSON illisible sans lever', async () => {
    await expect(service.handle('sinusiot/up/p', Buffer.from('pas du json'))).resolves.toBeUndefined();
    expect(ingest.fromDirect).not.toHaveBeenCalled();
  });
});
