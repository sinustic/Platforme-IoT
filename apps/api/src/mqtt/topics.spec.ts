import { routeTopic } from './topics.js';

describe('routeTopic', () => {
  it('reconnaît les événements up de ChirpStack', () => {
    expect(
      routeTopic('application/0b2a/device/a84041000181c2e1/event/up'),
    ).toEqual({
      kind: 'chirpstack',
    });
  });

  it("extrait l'objet d'un envoi direct", () => {
    expect(routeTopic('sinusiot/mairie-abc/up/nexus-0042')).toEqual({
      kind: 'direct',
      tenantSlug: 'mairie-abc',
      deviceId: 'nexus-0042',
    });
  });

  it('ignore les autres topics', () => {
    expect(
      routeTopic('application/0b2a/device/a84041000181c2e1/event/join'),
    ).toEqual({
      kind: 'ignored',
    });
    expect(routeTopic('sinusiot/mairie-abc/up/')).toEqual({ kind: 'ignored' });
    expect(routeTopic('sinusiot/up/nexus-0042')).toEqual({ kind: 'ignored' });
  });
});
