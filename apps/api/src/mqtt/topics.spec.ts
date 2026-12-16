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

  it('reconnaît les événements d’ordres et les accusés directs', () => {
    expect(
      routeTopic('application/0b2a/device/a84041000181c2e1/event/txack'),
    ).toEqual({ kind: 'chirpstack-downlink', event: 'txack' });
    expect(
      routeTopic('application/0b2a/device/a84041000181c2e1/event/ack'),
    ).toEqual({ kind: 'chirpstack-downlink', event: 'ack' });
    expect(routeTopic('sinusiot/mairie-abc/ack/nexus-0042')).toEqual({
      kind: 'direct-ack',
      tenantSlug: 'mairie-abc',
      deviceId: 'nexus-0042',
    });
    expect(routeTopic('sinusiot/mairie-abc/down/nexus-0042')).toEqual({
      kind: 'ignored',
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
