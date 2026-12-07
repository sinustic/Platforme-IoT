import { BadRequestException } from '@nestjs/common';
import { IngestService } from './ingest.service.js';
import type { MessageStoreService } from './message-store.service.js';

describe('IngestService', () => {
  const store = {
    store: vi.fn().mockResolvedValue({
      stored: true,
      deviceId: 'd1',
      measurements: 1,
      duplicate: false,
    }),
  } as unknown as MessageStoreService;
  const service = new IngestService(store);

  it('normalise un envoi direct puis le confie au stockage', async () => {
    const { message, result } = await service.fromDirect(
      { deviceId: 'x1', measurements: { temperature: 20 } },
      'mqtt',
    );
    expect(message.device).toEqual({ source: 'direct', externalId: 'x1' });
    expect(message.transport).toEqual({ protocol: 'mqtt' });
    expect(result.stored).toBe(true);
    expect(store.store).toHaveBeenCalledWith(message, {});
  });

  it('transforme une charge invalide en 400 sans rien stocker', async () => {
    vi.mocked(store.store).mockClear();
    await expect(service.fromChirpstack({})).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(store.store).not.toHaveBeenCalled();
  });
});
