import { BadRequestException } from '@nestjs/common';
import { normalizeExternalId } from './devices.service.js';

describe('normalizeExternalId', () => {
  it('met le DevEUI en minuscules pour ChirpStack', () => {
    expect(normalizeExternalId('chirpstack', 'A84041000181C2E1')).toBe(
      'a84041000181c2e1',
    );
  });

  it('refuse un DevEUI mal formé', () => {
    expect(() => normalizeExternalId('chirpstack', 'abc')).toThrow(
      BadRequestException,
    );
  });

  it("laisse l'identifiant direct tel quel", () => {
    expect(normalizeExternalId('direct', 'Nexus-0042')).toBe('Nexus-0042');
  });
});
