import { isShareToken, newShareToken } from './shares.service.js';

describe('jeton de partage', () => {
  it('fait 32 caractères base64url et change à chaque fois', () => {
    const a = newShareToken();
    expect(isShareToken(a)).toBe(true);
    expect(a).not.toBe(newShareToken());
  });

  it('rejette les formes invalides', () => {
    for (const t of ['', 'court', 'a'.repeat(33), 'a'.repeat(31) + '/'])
      expect(isShareToken(t)).toBe(false);
  });
});
