import { describe, it, expect } from 'vitest';
import { dateOnly, decimalToJson, dedupeColumnNames, int64ToJson, toJsonSafe } from './normalize';

describe('dedupeColumnNames', () => {
  it('keeps the first name and numbers later repeats', () => {
    expect(dedupeColumnNames(['id', 'id', 'name', 'id'])).toEqual(['id', 'id_2', 'name', 'id_3']);
  });

  it('skips names the result already has, wherever they appear', () => {
    expect(dedupeColumnNames(['id', 'id', 'id_2'])).toEqual(['id', 'id_3', 'id_2']);
    expect(dedupeColumnNames(['a_2', 'a', 'a'])).toEqual(['a_2', 'a', 'a_3']);
  });

  it('leaves unique names (case-sensitive, like row keys) alone', () => {
    expect(dedupeColumnNames(['ID', 'id', ''])).toEqual(['ID', 'id', '']);
  });
});

describe('int64ToJson', () => {
  it('returns a number for safe integers and the exact string beyond 2^53', () => {
    expect(int64ToJson('42')).toBe(42);
    expect(int64ToJson('-7')).toBe(-7);
    expect(int64ToJson('9007199254740993')).toBe('9007199254740993');
    expect(int64ToJson(BigInt('18446744073709551615'))).toBe('18446744073709551615');
    expect(int64ToJson(BigInt(12))).toBe(12);
  });
});

describe('decimalToJson', () => {
  it('returns a number when it converts exactly, else the string', () => {
    expect(decimalToJson('123.45')).toBe(123.45);
    expect(decimalToJson('0.10')).toBe(0.1);
    expect(decimalToJson('-0.00')).toBe(0);
    expect(decimalToJson('12345678901234567890.12')).toBe('12345678901234567890.12');
    expect(decimalToJson('0.1000000000000000055511151231257827')).toBe('0.1000000000000000055511151231257827');
    expect(decimalToJson('NaN')).toBe('NaN');
  });

  it('returns a number when its shortest text has an exponent but the value is exact', () => {
    expect(decimalToJson('0.0000001000')).toBe(1e-7);
    expect(decimalToJson('-0.00000012500')).toBe(-1.25e-7);
    expect(decimalToJson('1000000000000000000000.00')).toBe(1e21);
    expect(decimalToJson('0.000000100000000000000001')).toBe('0.000000100000000000000001');
    expect(decimalToJson('176366.841428571429')).toBe('176366.841428571429');
  });
});

describe('dateOnly', () => {
  it("takes a string's leading date, or a Date's UTC day", () => {
    expect(dateOnly('2024-01-15T00:00:00.000Z')).toBe('2024-01-15');
    expect(dateOnly(new Date(Date.UTC(2024, 0, 15)))).toBe('2024-01-15');
  });
});

describe('toJsonSafe', () => {
  it('makes driver values survive JSON.stringify', () => {
    class BigQueryDate {
      constructor(readonly value: string) {}
    }
    class Big {
      constructor(private readonly text: string) {}
      toString() {
        return this.text;
      }
    }
    const row = {
      big: BigInt('9007199254740993'),
      small: BigInt(5),
      when: new Date('2024-01-15T10:00:00Z'),
      bad: new Date('nope'),
      bytes: new Uint8Array([104, 105]),
      nan: Number.NaN,
      inf: Number.POSITIVE_INFINITY,
      wrapper: new BigQueryDate('2024-01-15'),
      decimal: new Big('12.50'),
      nested: { list: [BigInt(1), null, undefined], map: new Map([['k', BigInt(2)]]) },
    };
    const safe = toJsonSafe(row);
    expect(safe).toEqual({
      big: '9007199254740993',
      small: 5,
      when: '2024-01-15T10:00:00.000Z',
      bad: null,
      bytes: 'aGk=',
      nan: null,
      inf: null,
      wrapper: '2024-01-15',
      decimal: '12.50',
      nested: { list: [1, null, null], map: { k: 2 } },
    });
    expect(() => JSON.stringify(safe)).not.toThrow();
  });
});
