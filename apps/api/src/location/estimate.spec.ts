import { distanceM, estimateLocation, rangeFromRssi } from './estimate.js';

const gw = (id: string, latitude: number, longitude: number, rssi: number) => ({
  gatewayId: id,
  latitude,
  longitude,
  rssi,
  frames: 10,
});

describe('estimateLocation', () => {
  it('donne une portée plus grande pour un signal plus faible', () => {
    expect(rangeFromRssi(-120)).toBeGreaterThan(rangeFromRssi(-100));
    expect(rangeFromRssi(-30)).toBe(200);
    expect(rangeFromRssi(-160)).toBe(15_000);
  });

  it('mesure les distances (Cotonou → Porto-Novo, environ 29 km)', () => {
    const d = distanceM(
      { latitude: 6.3654, longitude: 2.4183 },
      { latitude: 6.4969, longitude: 2.6289 },
    );
    expect(d).toBeGreaterThan(27_000);
    expect(d).toBeLessThan(31_000);
  });

  it('sans passerelle exploitable, ne propose rien', () => {
    expect(estimateLocation([])).toBeNull();
    expect(estimateLocation([{ ...gw('a', 6, 2, -90), frames: 0 }])).toBeNull();
  });

  it('avec une seule passerelle, place l’objet sur elle avec la portée comme rayon', () => {
    const e = estimateLocation([gw('a', 6.3654, 2.4183, -110)])!;
    expect(e).toMatchObject({
      latitude: 6.3654,
      longitude: 2.4183,
      method: 'single-gateway',
      gateways: 1,
    });
    expect(e.radiusM).toBe(Math.round(rangeFromRssi(-110)));
  });

  it('avec plusieurs passerelles, se rapproche de la mieux reçue', () => {
    const a = gw('a', 6.36, 2.4, -85);
    const b = gw('b', 6.4, 2.44, -115);
    const e = estimateLocation([a, b])!;
    expect(e.method).toBe('weighted-centroid');
    expect(distanceM(e, a)).toBeLessThan(distanceM(e, b));
    expect(e.radiusM).toBeGreaterThanOrEqual(200);
    expect(e.radiusM).toBeGreaterThanOrEqual(Math.round(rangeFromRssi(-85)));
  });

  it('à signal égal, place l’objet au milieu', () => {
    const e = estimateLocation([
      gw('a', 6.3, 2.4, -100),
      gw('b', 6.4, 2.4, -100),
    ])!;
    expect(e.latitude).toBeCloseTo(6.35, 5);
    expect(e.longitude).toBeCloseTo(2.4, 5);
  });
});
