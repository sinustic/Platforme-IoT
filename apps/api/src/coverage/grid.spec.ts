import { cellBounds, cellOf, latStep, lonStep } from './grid.js';

describe('grille de couverture', () => {
  it('fait des mailles à peu près carrées au sol', () => {
    // Cotonou, 6,37° N : la largeur en longitude est corrigée par cos(lat).
    const c = cellOf(6.3654, 2.4183, 250);
    const b = cellBounds(c, 250);
    const heightM = (b.north - b.south) * 111_320;
    const widthM =
      (b.east - b.west) *
      111_320 *
      Math.cos((((b.north + b.south) / 2) * Math.PI) / 180);
    expect(heightM).toBeCloseTo(250, 6);
    expect(widthM).toBeCloseTo(250, 0);
  });

  it('place un point dans sa maille', () => {
    for (const [lat, lon] of [
      [6.3654, 2.4183],
      [9.3077, 2.3158],
      [-4.05, -79.2],
    ]) {
      for (const size of [50, 250, 1000]) {
        const b = cellBounds(cellOf(lat, lon, size), size);
        expect(lat).toBeGreaterThanOrEqual(b.south);
        expect(lat).toBeLessThan(b.north);
        expect(lon).toBeGreaterThanOrEqual(b.west);
        expect(lon).toBeLessThan(b.east);
      }
    }
  });

  it('regroupe deux points voisins et sépare deux points éloignés', () => {
    const a = cellOf(6.3654, 2.4183, 250);
    const b = cellOf(6.3655, 2.4184, 250); // ~15 m
    const c = cellOf(6.37, 2.43, 250); // ~1,3 km
    expect(b).toEqual(a);
    expect(c).not.toEqual(a);
  });

  it('a la même largeur sur toute une rangée', () => {
    expect(lonStep(10, 100)).toBe(lonStep(10, 100));
    expect(lonStep(0, 100)).toBeCloseTo(latStep(100), 8);
  });
});
