import { bucketSeconds } from './measurements.service.js';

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
