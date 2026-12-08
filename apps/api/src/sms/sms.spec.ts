import { renderTemplate } from './providers.js';
import { open, seal } from './secret-box.js';

describe('SMS', () => {
  it('remplit le modèle d’un agrégateur en JSON et en formulaire', () => {
    const text = 'Alerte : "froid" > 8 °C\nVoir';
    expect(
      renderTemplate(
        '{"msisdn":"{{to}}","message":"{{ text }}","sender":"{{from}}"}',
        { to: '+2290100000000', text, from: 'SinusIoT' },
        'json',
      ),
    ).toBe(
      '{"msisdn":"+2290100000000","message":"Alerte : \\"froid\\" > 8 °C\\nVoir","sender":"SinusIoT"}',
    );
    expect(
      JSON.parse(renderTemplate('{"m":"{{text}}"}', { text }, 'json')).m,
    ).toBe(text);
    expect(
      renderTemplate(
        'to={{to}}&msg={{text}}',
        { to: '+229 01', text: 'a&b' },
        'form',
      ),
    ).toBe('to=%2B229%2001&msg=a%26b');
  });

  it('chiffre et déchiffre les secrets, et détecte une altération', () => {
    process.env.SECRETS_KEY ??= 'cle-de-test-suffisamment-longue-pour-aes';
    const sealed = seal('{"authToken":"abc"}');
    expect(sealed).toMatch(/^v1\./);
    expect(sealed).not.toContain('abc');
    expect(open(sealed)).toBe('{"authToken":"abc"}');
    const parts = sealed.split('.');
    parts[3] = Buffer.from('autre chose').toString('base64url');
    expect(() => open(parts.join('.'))).toThrow();
  });
});
