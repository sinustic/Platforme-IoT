import { BadRequestException } from '@nestjs/common';
import { IngestService } from './ingest.service.js';

describe('IngestService', () => {
  const service = new IngestService();

  it('normalise un envoi direct', () => {
    const msg = service.fromDirect(
      { deviceId: 'x1', measurements: { temperature: 20 } },
      'mqtt',
    );
    expect(msg.device).toEqual({ source: 'direct', externalId: 'x1' });
    expect(msg.transport).toEqual({ protocol: 'mqtt' });
  });

  it('transforme une charge invalide en 400', () => {
    expect(() => service.fromChirpstack({})).toThrow(BadRequestException);
  });
});
