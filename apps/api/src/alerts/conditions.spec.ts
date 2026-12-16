import {
  breaches,
  formatMinutes,
  judgeNumber,
  judgeState,
  normalizeState,
  openedText,
  ratePerHour,
  reminderText,
  resolvedText,
  testText,
} from './conditions.js';

describe('conditions d’alerte', () => {
  it('compare selon l’opérateur', () => {
    expect(breaches('gt', 8.1, 8)).toBe(true);
    expect(breaches('gt', 8, 8)).toBe(false);
    expect(breaches('gte', 8, 8)).toBe(true);
    expect(breaches('lt', 1.9, 2)).toBe(true);
    expect(breaches('lte', 2.1, 2)).toBe(false);
  });

  it('écrit des durées lisibles', () => {
    expect(formatMinutes(45)).toBe('45 min');
    expect(formatMinutes(120)).toBe('2 h');
    expect(formatMinutes(1500)).toBe('1 j 1 h');
  });

  const threshold = {
    name: 'Froid',
    kind: 'THRESHOLD' as const,
    severity: 'CRITICAL' as const,
    measurement: 'temperature',
    operator: 'gt',
    threshold: 8,
    silenceMinutes: null,
  };

  it('rédige un SMS court et explicite', () => {
    expect(openedText(threshold, 'Chambre froide 2', 9.25)).toBe(
      '[SinusIoT] Critique : Chambre froide 2, temperature = 9,25 (seuil > 8, Froid).',
    );
    expect(resolvedText(threshold, 'Chambre froide 2', 6)).toBe(
      "[SinusIoT] Fin d'alerte : Chambre froide 2, temperature revenu à 6 (Froid).",
    );
    expect(
      openedText(
        {
          ...threshold,
          kind: 'SILENCE',
          severity: 'WARNING',
          silenceMinutes: 120,
          name: 'Muet',
        },
        'Pompe',
      ),
    ).toBe("[SinusIoT] Attention : Pompe n'a rien envoyé depuis 2 h (Muet).");
  });

  it('compare à une plage', () => {
    expect(breaches('outside', 1.9, 2, 8)).toBe(true);
    expect(breaches('outside', 8, 2, 8)).toBe(false);
    expect(breaches('between', 5, 2, 8)).toBe(true);
    expect(breaches('between', 8.5, 2, 8)).toBe(false);
  });

  it('ne termine l’alerte qu’au-delà de la marge d’hystérésis', () => {
    expect(judgeNumber('gt', 5.1, 5, undefined, 0.2)).toBe('breach');
    expect(judgeNumber('gt', 4.9, 5, undefined, 0.2)).toBe('hold');
    expect(judgeNumber('gt', 4.7, 5, undefined, 0.2)).toBe('clear');
    expect(judgeNumber('gt', 4.9, 5)).toBe('clear');
    expect(judgeNumber('lt', 2.1, 2, undefined, 0.5)).toBe('hold');
    expect(judgeNumber('lt', 2.6, 2, undefined, 0.5)).toBe('clear');
    // Chaîne du froid 2–8 °C, marge 0,5 : fin d'alerte entre 2,5 et 7,5.
    expect(judgeNumber('outside', 8.3, 2, 8, 0.5)).toBe('breach');
    expect(judgeNumber('outside', 7.8, 2, 8, 0.5)).toBe('hold');
    expect(judgeNumber('outside', 7, 2, 8, 0.5)).toBe('clear');
    expect(judgeNumber('between', 1.8, 2, 8, 0.5)).toBe('hold');
    expect(judgeNumber('between', 1.4, 2, 8, 0.5)).toBe('clear');
  });

  it('reconnaît les états allumé/éteint et les textes', () => {
    expect(normalizeState(true)).toBe('true');
    expect(normalizeState('Allumé')).toBe('true');
    expect(normalizeState('OFF')).toBe('false');
    expect(normalizeState(0)).toBe('false');
    expect(normalizeState(' Alarme ')).toBe('alarme');
    expect(normalizeState('')).toBeNull();
    expect(judgeState('true', 'on')).toBe('breach');
    expect(judgeState('allumé', false)).toBe('clear');
    expect(judgeState('ouvert', 'Ouvert')).toBe('breach');
    expect(judgeState('ouvert', 'fermé')).toBe('clear');
    expect(judgeState('ouvert', null)).toBeNull();
  });

  it('calcule une vitesse par heure', () => {
    const t0 = new Date('2026-12-16T10:00:00Z');
    const t1 = new Date('2026-12-16T10:30:00Z');
    expect(
      ratePerHour({ time: t0, value: 120 }, { time: t1, value: 135 }, 0),
    ).toBe(30);
    expect(
      ratePerHour(
        { time: t0, value: 120 },
        { time: t1, value: 135 },
        45 * 60_000,
      ),
    ).toBeNull();
  });

  it('rédige les SMS des nouveaux types de règles', () => {
    const crue = {
      ...threshold,
      name: 'Crue',
      kind: 'RATE' as const,
      measurement: 'niveau_cm',
      threshold: 20,
      windowMinutes: 60,
    };
    expect(openedText(crue, 'Limnimètre Ouémé', 31.5)).toBe(
      '[SinusIoT] Critique : Limnimètre Ouémé, niveau_cm monte de 31,5/h sur 1 h (seuil > 20/h, Crue).',
    );
    expect(resolvedText(crue, 'Limnimètre Ouémé', 4)).toBe(
      "[SinusIoT] Fin d'alerte : Limnimètre Ouémé, niveau_cm varie de 4/h (Crue).",
    );
    const froid = {
      ...threshold,
      operator: 'outside',
      threshold: 2,
      thresholdHigh: 8,
    };
    expect(openedText(froid, 'Frigo vaccins', 9.1, 30)).toBe(
      '[SinusIoT] Critique : Frigo vaccins, temperature = 9,1 depuis 30 min (plage 2 à 8, Froid).',
    );
    const feu = {
      ...threshold,
      name: 'Feu',
      kind: 'STATE' as const,
      measurement: 'fumee',
      stateValue: 'true',
    };
    expect(openedText(feu, 'Détecteur forêt 3', 'true')).toBe(
      '[SinusIoT] Critique : Détecteur forêt 3, fumee = allumé (Feu).',
    );
    expect(resolvedText(feu, 'Détecteur forêt 3', 'false')).toBe(
      "[SinusIoT] Fin d'alerte : Détecteur forêt 3, fumee revenu à éteint (Feu).",
    );
  });

  it('rédige les relances et les essais datés', () => {
    expect(
      reminderText(
        '[SinusIoT] Critique : Pompe, pression = 1 (seuil < 2, Pression).',
        1,
        3,
        new Date('2026-12-16T10:00:00Z'),
        new Date('2026-12-16T10:15:00Z'),
      ),
    ).toBe(
      '[SinusIoT] Relance 1/3, non prise en charge depuis 15 min : Critique : Pompe, pression = 1 (seuil < 2, Pression).',
    );
    // Heure d'affichage par défaut : Afrique de l'Ouest (UTC+1).
    expect(testText('Crue', new Date('2026-12-16T10:05:00Z'))).toBe(
      '[SinusIoT] Essai de la règle « Crue », envoyé le 16/12/2026 à 11:05. Aucune action requise.',
    );
  });
});
