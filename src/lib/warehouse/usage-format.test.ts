import { describe, expect, it } from 'vitest';
import { formatQueryBytes, formatQuerySeconds } from './usage-format';

describe('formatQueryBytes', () => {
  it('prints binary units, and — for an engine that reported none', () => {
    expect(formatQueryBytes(null)).toBe('—');
    expect(formatQueryBytes(0)).toBe('0 bytes');
    expect(formatQueryBytes(1023)).toBe('1023 bytes');
    expect(formatQueryBytes(1536)).toBe('1.5 KB');
    expect(formatQueryBytes(10 * 1024 ** 3)).toBe('10 GB');
    expect(formatQueryBytes(2.25 * 1024 ** 4)).toBe('2.3 TB');
  });
});

describe('formatQuerySeconds', () => {
  it('prints seconds to a tenth', () => {
    expect(formatQuerySeconds(98_050)).toBe('98.1 s');
    expect(formatQuerySeconds(3_600_000)).toBe('3,600 s');
  });
});
