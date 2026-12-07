import {
  breaches,
  formatMinutes,
  openedText,
  resolvedText,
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
});
