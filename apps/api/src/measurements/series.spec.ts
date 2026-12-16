import { bucketSeconds, seriesPlan } from './measurements.service.js';

describe('bucketSeconds', () => {
  const from = new Date('2027-01-01T00:00:00Z');
  it('vise environ 300 points', () => {
    expect(bucketSeconds(from, new Date('2027-01-31T00:00:00Z'))).toBe(8640);
  });
  it("n'agrège jamais à moins d'une minute", () => {
    expect(bucketSeconds(from, new Date('2027-01-01T01:00:00Z'))).toBe(60);
  });
  it('respecte le nombre de points demandé', () => {
    expect(bucketSeconds(from, new Date('2027-01-02T00:00:00Z'), 24)).toBe(
      3600,
    );
  });
});

describe('seriesPlan', () => {
  it('lit les données brutes sous l’heure', () => {
    expect(seriesPlan(60)).toEqual({ source: 'raw', bucketSeconds: 60 });
    expect(seriesPlan(3599)).toEqual({ source: 'raw', bucketSeconds: 3599 });
  });
  it('lit l’agrégat horaire et arrondit à l’heure', () => {
    // 30 jours sur 300 points : 2,4 h arrondies à 3 h.
    expect(seriesPlan(8640)).toEqual({
      source: 'hourly',
      bucketSeconds: 10800,
    });
    expect(seriesPlan(3600)).toEqual({ source: 'hourly', bucketSeconds: 3600 });
  });
  it('lit l’agrégat journalier au-delà d’un jour', () => {
    // Un an sur 300 points : 29,2 h arrondies à 2 jours.
    expect(seriesPlan(105120)).toEqual({
      source: 'daily',
      bucketSeconds: 172800,
    });
  });
});
