import { sanitize } from './audit.interceptor.js';
import { validatePatch } from '../retention/retention.service.js';

describe("journal d'audit", () => {
  it('masque les secrets et tronque les valeurs longues', () => {
    expect(
      sanitize({
        name: 'Capteur',
        password: 'p',
        clientSecret: 's',
        apiKey: 'k',
        config: { token: 't' },
        note: 'x'.repeat(300),
        nested: { a: { b: { c: 1 } } },
      }),
    ).toEqual({
      name: 'Capteur',
      password: '•••',
      clientSecret: '•••',
      apiKey: '•••',
      config: '•••',
      note: `${'x'.repeat(200)}…`,
      nested: { a: '…' },
    });
  });
});

describe('durées de conservation', () => {
  it('accepte une durée dans les bornes et le retour au défaut', () => {
    expect(validatePatch({ measurements: 365, uplinks: null })).toEqual([]);
  });

  it('refuse les durées hors bornes, les catégories figées et inconnues', () => {
    expect(validatePatch({ measurements: 5 })).toEqual([
      'Mesures : entre 30 et 3650 jours',
    ]);
    expect(validatePatch({ audit: 30 })).toEqual([
      'Journal d’audit : durée fixée par la plateforme',
    ]);
    expect(validatePatch({ foo: 10 })).toEqual(['catégorie inconnue : foo']);
  });
});
