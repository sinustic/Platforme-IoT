import {
  atLeast,
  atMost,
  availability,
  percentile,
  projectedAutonomyDays,
  ratio,
} from './indicators.js';

const d = (s: string) => new Date(`2027-01-${s}Z`);

describe('availability', () => {
  const from = d('01T00:00:00');
  const to = d('11T00:00:00'); // 10 jours

  it('vaut 1 sans panne', () => {
    expect(availability([], from, to)).toBe(1);
  });

  it('retire la durée des pannes rognées à la période', () => {
    const a = availability(
      [
        { start: d('01T00:00:00'), end: d('01T12:00:00') }, // 12 h
        { start: new Date('2026-12-31T12:00:00Z'), end: d('01T06:00:00') }, // déjà comptée
        { start: d('10T12:00:00'), end: null }, // 12 h jusqu'à la fin
      ],
      from,
      to,
    );
    expect(a).toBeCloseTo(1 - 1 / 10, 6);
  });

  it('ne compte pas deux fois des pannes qui se chevauchent', () => {
    const a = availability(
      [
        { start: d('02T00:00:00'), end: d('03T00:00:00') },
        { start: d('02T12:00:00'), end: d('03T12:00:00') },
      ],
      from,
      to,
    );
    expect(a).toBeCloseTo(1 - 1.5 / 10, 6);
  });

  it('est null sur une période vide', () => {
    expect(availability([], to, from)).toBeNull();
  });
});

describe('percentile', () => {
  it('interpole', () => {
    expect(percentile([10, 20, 30, 40], 50)).toBe(25);
    expect(percentile([5], 95)).toBe(5);
    expect(percentile([], 50)).toBeNull();
  });
});

describe('projectedAutonomyDays', () => {
  it('extrapole la baisse jusqu’au seuil', () => {
    expect(
      projectedAutonomyDays(
        {
          name: 'battery',
          unit: '%',
          last: 80,
          slopePerDay: -0.1,
          spanDays: 30,
        },
        3,
      ),
    ).toBeCloseTo(800);
    expect(
      projectedAutonomyDays(
        {
          name: 'battery.voltage',
          unit: 'V',
          last: 3.6,
          slopePerDay: -0.001,
          spanDays: 30,
        },
        3.0,
      ),
    ).toBeCloseTo(600);
  });

  it('refuse une tendance sur moins d’un jour', () => {
    expect(
      projectedAutonomyDays(
        {
          name: 'battery',
          unit: '%',
          last: 80,
          slopePerDay: -5,
          spanDays: 0.5,
        },
        3,
      ),
    ).toBeNull();
  });

  it('juge stable une baisse insignifiante', () => {
    expect(
      projectedAutonomyDays(
        {
          name: 'battery.voltage',
          unit: 'V',
          last: 3.6,
          slopePerDay: -1e-9,
          spanDays: 30,
        },
        3,
      ),
    ).toBe(Infinity);
  });

  it('est infinie si la batterie ne baisse pas', () => {
    expect(
      projectedAutonomyDays(
        { name: 'battery', unit: '%', last: 90, slopePerDay: 0.2, spanDays: 5 },
        3,
      ),
    ).toBe(Infinity);
  });
});

describe('verdicts', () => {
  it('compare aux cibles', () => {
    expect(atLeast(0.96, 0.95)).toBe('ok');
    expect(atLeast(0.9, 0.95)).toBe('ko');
    expect(atLeast(null, 0.95)).toBe('na');
    expect(atMost(100, 120)).toBe('ok');
    expect(atMost(130, 120)).toBe('ko');
    expect(ratio(1, 0)).toBeNull();
    expect(ratio(2, 3)).toBe(0.6667);
  });
});
