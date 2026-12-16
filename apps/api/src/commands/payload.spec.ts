import {
  buildPayload,
  checkParam,
  encodeValue,
  normalizeHex,
  PayloadError,
} from './payload.js';

describe('charges des ordres', () => {
  it('normalise l’hexadécimal', () => {
    expect(normalizeHex('0x01 FF:0a')).toBe('01ff0a');
    expect(normalizeHex('')).toBe('');
    expect(() => normalizeHex('abc')).toThrow(PayloadError);
    expect(() => normalizeHex('zz')).toThrow(PayloadError);
    expect(() => normalizeHex('00'.repeat(243))).toThrow(/242/);
  });

  it('code les valeurs en gros-boutiste', () => {
    const p = { label: 'Cadence', type: 'u16' as const, min: 1, max: 1440 };
    expect(encodeValue(p, 15)).toBe('000f');
    expect(encodeValue(p, 1440)).toBe('05a0');
    expect(encodeValue({ ...p, type: 'i16', min: -100 }, -2)).toBe('fffe');
    expect(encodeValue({ ...p, type: 'u8', max: 255 }, 255)).toBe('ff');
    expect(encodeValue({ ...p, type: 'u32', max: 100000 }, 70000)).toBe(
      '00011170',
    );
    expect(() => encodeValue(p, 0)).toThrow(/entre 1 et 1440/);
    expect(() => encodeValue(p, 1.5)).toThrow(/entier/);
  });

  it('vérifie les bornes d’un paramètre', () => {
    expect(() =>
      checkParam({ label: 'x', type: 'u8', min: 0, max: 300 }),
    ).toThrow(/u8/);
    expect(() =>
      checkParam({ label: 'x', type: 'u16', min: 10, max: 1 }),
    ).toThrow(/minimum/);
    expect(() =>
      checkParam({ label: 'x', type: 'i8', min: -128, max: 127 }),
    ).not.toThrow();
  });

  it('assemble la charge d’un modèle', () => {
    expect(buildPayload({ payloadHex: '0101', param: null }, undefined)).toBe(
      '0101',
    );
    expect(() => buildPayload({ payloadHex: '01', param: null }, 3)).toThrow(
      /ne prend pas/,
    );
    const param = { label: 'Cadence', type: 'u16' as const, min: 1, max: 60 };
    expect(buildPayload({ payloadHex: '02', param }, 15)).toBe('02000f');
    expect(() => buildPayload({ payloadHex: '02', param }, null)).toThrow(
      /manquante/,
    );
  });
});
