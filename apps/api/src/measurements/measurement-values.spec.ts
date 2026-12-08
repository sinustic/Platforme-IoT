import {
  fromStoredValue,
  toStoredValue,
  uniqueByName,
} from './measurement-values.js';

describe('valeurs de mesure', () => {
  it('range chaque type dans sa colonne et le relit', () => {
    for (const v of [21.5, 'ouvert', false]) {
      expect(fromStoredValue(toStoredValue(v))).toBe(v);
    }
    expect(toStoredValue(0)).toEqual({
      valueNum: 0,
      valueText: null,
      valueBool: null,
    });
  });

  it('garde la dernière valeur quand une grandeur est répétée', () => {
    expect(
      uniqueByName([
        { name: 't', value: 1 },
        { name: 'h', value: 2 },
        { name: 't', value: 3 },
      ]),
    ).toEqual([
      { name: 't', value: 3 },
      { name: 'h', value: 2 },
    ]);
  });
});
