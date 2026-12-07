import { csvLine, csvText, csvValue } from './csv.js';

describe('CSV', () => {
  it('formate les nombres selon le dialecte', () => {
    expect(csvValue(4.25, 'comma')).toBe('4.25');
    expect(csvValue(4.25, 'semicolon')).toBe('4,25');
    expect(csvValue(-3, 'semicolon')).toBe('-3');
    expect(csvValue(true, 'comma')).toBe('true');
    expect(csvValue(null, 'comma')).toBe('');
  });

  it('échappe les séparateurs, guillemets et retours à la ligne', () => {
    expect(csvText('Chambre froide, marché', 'comma')).toBe(
      '"Chambre froide, marché"',
    );
    expect(csvText('Chambre froide, marché', 'semicolon')).toBe(
      'Chambre froide, marché',
    );
    expect(csvText('dit "ok"', 'comma')).toBe('"dit ""ok"""');
    expect(csvText('a\nb', 'semicolon')).toBe('"a\nb"');
  });

  it('neutralise les formules de tableur', () => {
    expect(csvText('=HYPERLINK("x")', 'semicolon')).toBe(
      `"'=HYPERLINK(""x"")"`,
    );
    expect(csvText('+33', 'comma')).toBe("'+33");
    // Les nombres négatifs restent des nombres.
    expect(csvValue(-12.5, 'comma')).toBe('-12.5');
  });

  it('termine les lignes par CRLF', () => {
    expect(csvLine(['a', 'b'], 'semicolon')).toBe('a;b\r\n');
  });
});
