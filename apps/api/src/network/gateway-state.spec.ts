import {
  backOnlineText,
  formatDuration,
  gatewayState,
  offlineText,
} from './gateway-state.js';

describe('gatewayState', () => {
  const now = new Date('2026-12-07T12:00:00Z');
  const ago = (s: number) => new Date(now.getTime() - s * 1000);

  it('distingue jamais vue, en ligne et hors ligne', () => {
    expect(gatewayState(null, now, 180_000)).toBe('NEVER_SEEN');
    expect(gatewayState(ago(30), now, 180_000)).toBe('ONLINE');
    expect(gatewayState(ago(180), now, 180_000)).toBe('ONLINE');
    expect(gatewayState(ago(181), now, 180_000)).toBe('OFFLINE');
  });
});

describe('textes de notification', () => {
  it('formate les durées', () => {
    expect(formatDuration(20_000)).toBe('1 min');
    expect(formatDuration(4 * 60_000)).toBe('4 min');
    expect(formatDuration(125 * 60_000)).toBe('2 h 05');
    expect(formatDuration(76 * 3600_000)).toBe('3 j 4 h');
    expect(formatDuration(48 * 3600_000)).toBe('2 j');
  });

  it('annonce la panne et le retour', () => {
    const gw = { id: '0016c001f1500001', name: 'Cotonou centre' };
    expect(offlineText(gw, new Date('2026-12-07T10:42:00Z'))).toBe(
      '[SinusIoT] Réseau : passerelle Cotonou centre (0016c001f1500001) hors ligne, dernier signe à 11:42.',
    );
    expect(backOnlineText(gw, 17 * 60_000)).toBe(
      '[SinusIoT] Réseau : passerelle Cotonou centre (0016c001f1500001) de nouveau en ligne après 17 min.',
    );
  });
});
