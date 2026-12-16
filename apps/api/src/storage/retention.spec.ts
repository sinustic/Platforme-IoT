import { retentionDays } from './retention.js';

describe('retentionDays', () => {
  it('applique les valeurs par défaut', () => {
    expect(retentionDays('uplinks', {})).toBe(90);
    expect(retentionDays('measurements', {})).toBe(0);
    expect(retentionDays('measurements_hourly', {})).toBe(0);
  });

  it('lit la variable d’environnement', () => {
    expect(
      retentionDays('measurements', {
        STORAGE_RETENTION_MEASUREMENTS_DAYS: '730',
      }),
    ).toBe(730);
    expect(
      retentionDays('uplinks', { STORAGE_RETENTION_UPLINKS_DAYS: '0' }),
    ).toBe(0);
  });

  it('refuse une valeur invalide ou trop courte', () => {
    expect(() =>
      retentionDays('uplinks', { STORAGE_RETENTION_UPLINKS_DAYS: 'abc' }),
    ).toThrow(/nombre entier/);
    expect(() =>
      retentionDays('uplinks', { STORAGE_RETENTION_UPLINKS_DAYS: '-5' }),
    ).toThrow(/nombre entier/);
    expect(() =>
      retentionDays('uplinks', { STORAGE_RETENTION_UPLINKS_DAYS: '7' }),
    ).toThrow(/30 jours minimum/);
    expect(() =>
      retentionDays('measurements', {
        STORAGE_RETENTION_MEASUREMENTS_DAYS: '45',
      }),
    ).toThrow(/60 jours minimum/);
  });
});
