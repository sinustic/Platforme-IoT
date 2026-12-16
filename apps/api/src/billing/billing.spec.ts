import { isOver, parsePeriod, periodOf, previousPeriod } from './period.js';
import { charges } from './pricing.js';
import { usageCsv } from './usage-csv.js';
import type { UsageReport } from './usage.service.js';

describe('mois de facturation', () => {
  it('lit AAAA-MM en UTC', () => {
    const p = parsePeriod('2026-12')!;
    expect(p.start.toISOString()).toBe('2026-12-01T00:00:00.000Z');
    expect(p.end.toISOString()).toBe('2027-01-01T00:00:00.000Z');
    expect(parsePeriod('2026-13')).toBeNull();
    expect(parsePeriod('26-1')).toBeNull();
  });

  it('passe au mois précédent, année comprise', () => {
    expect(previousPeriod(parsePeriod('2027-01')!).key).toBe('2026-12');
    expect(periodOf(new Date('2026-03-31T23:59:59Z')).key).toBe('2026-03');
  });

  it('un mois est terminé à minuit UTC du 1er suivant', () => {
    const p = parsePeriod('2026-11')!;
    expect(isOver(p, new Date('2026-11-30T23:59:59Z'))).toBe(false);
    expect(isOver(p, new Date('2026-12-01T00:00:00Z'))).toBe(true);
  });
});

describe('montant du mois', () => {
  const grid = {
    pricePerDevice: 300,
    monthlyFee: 5000,
    smsIncluded: 10,
    smsPrice: 25,
  };

  it('forfait + objets actifs + SMS au-delà des inclus', () => {
    expect(charges(grid, { billedDevices: 12, smsPlatform: 14 })).toEqual({
      fee: 5000,
      devices: 3600,
      smsBilled: 4,
      sms: 100,
      total: 8700,
    });
  });

  it('aucun SMS facturé sous le seuil inclus', () => {
    expect(charges(grid, { billedDevices: 0, smsPlatform: 3 }).total).toBe(
      5000,
    );
  });
});

describe('export CSV', () => {
  it('une ligne par espace, neutralise les formules', () => {
    const report = {
      tenantId: 'x',
      slug: 'labo',
      name: '=Labo; test',
      month: '2026-11',
      provisional: false,
      closedAt: new Date(),
      plan: {
        code: 'EDUCATION',
        name: 'Éducation',
        pricePerDevice: 300,
        monthlyFee: 0,
        smsIncluded: 0,
        smsPrice: 0,
      },
      billingMode: 'ACTIVE',
      declaredDevices: 5,
      enabledDevices: 5,
      activeDevices: 4,
      billedDevices: 4,
      messages: 120,
      smsPlatform: 0,
      charges: { fee: 0, devices: 1200, sms: 0, smsBilled: 0, total: 1200 },
      currency: 'XOF',
      spaces: [],
    } satisfies UsageReport;
    const csv = usageCsv([report], 'semicolon');
    const lines = csv.split('\r\n');
    expect(lines[0].startsWith('﻿mois;espace')).toBe(true);
    expect(lines[1]).toBe(
      `2026-11;"'=Labo; test";labo;Éducation;clos;actifs;5;5;4;4;120;0;300;0;0;0;1200;0;1200`,
    );
  });
});
