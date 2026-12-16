import {
  base32Decode,
  base32Encode,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  otpauthUri,
  totpCode,
  totpStep,
  verifyTotp,
} from './totp.js';

// Secret des vecteurs de test de la RFC 6238 (annexe B), SHA-1.
const RFC_SECRET = base32Encode(Buffer.from('12345678901234567890'));

describe('TOTP (RFC 6238)', () => {
  it('retrouve les vecteurs de test de la RFC (6 derniers chiffres)', () => {
    expect(totpCode(RFC_SECRET, totpStep(59_000))).toBe('287082');
    expect(totpCode(RFC_SECRET, totpStep(1111111109_000))).toBe('081804');
    expect(totpCode(RFC_SECRET, totpStep(2000000000_000))).toBe('279037');
  });

  it('encode et décode le base32', () => {
    const buf = Buffer.from('bonjour SinusIoT');
    expect(base32Decode(base32Encode(buf))).toEqual(buf);
    expect(generateTotpSecret()).toMatch(/^[A-Z2-7]{32}$/);
  });

  it('accepte un pas de décalage et refuse au-delà', () => {
    const now = 1_700_000_000_000;
    const step = totpStep(now);
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step), null, now)).toBe(
      step,
    );
    expect(
      verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step - 1), null, now),
    ).toBe(step - 1);
    expect(
      verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step - 3), null, now),
    ).toBeNull();
    expect(verifyTotp(RFC_SECRET, 'abcdef', null, now)).toBeNull();
  });

  it('refuse un code déjà utilisé (rejeu)', () => {
    const now = 1_700_000_000_000;
    const step = totpStep(now);
    const code = totpCode(RFC_SECRET, step);
    expect(verifyTotp(RFC_SECRET, code, step, now)).toBeNull();
    expect(verifyTotp(RFC_SECRET, code, step - 1, now)).toBe(step);
  });

  it('produit une adresse otpauth lisible par les applications', () => {
    expect(otpauthUri('ABC', 'ami@exemple.bj')).toBe(
      'otpauth://totp/SinusIoT%3Aami%40exemple.bj?secret=ABC&issuer=SinusIoT&algorithm=SHA1&digits=6&period=30',
    );
  });

  it('génère dix codes de secours distincts', () => {
    const codes = generateRecoveryCodes();
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const c of codes) expect(c).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}$/);
    expect(hashRecoveryCode(` ${codes[0].toUpperCase()} `)).toBe(
      hashRecoveryCode(codes[0]),
    );
  });
});
