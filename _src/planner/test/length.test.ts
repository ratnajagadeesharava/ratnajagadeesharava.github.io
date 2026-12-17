import { describe, expect, it } from 'vitest';
import { formatBoth, formatLength, parseLength } from '../src/units/length';

describe('parseLength', () => {
  it('parses imperial forms', () => {
    expect(parseLength("7'", 'imperial')).toBeCloseTo(2133.6);
    expect(parseLength('7\' 2"', 'imperial')).toBeCloseTo(2184.4);
    expect(parseLength("7'2", 'imperial')).toBeCloseTo(2184.4);
    expect(parseLength('86"', 'imperial')).toBeCloseTo(2184.4);
    expect(parseLength('5.5 ft', 'imperial')).toBeCloseTo(1676.4);
  });
  it('parses metric forms', () => {
    expect(parseLength('218 cm', 'metric')).toBeCloseTo(2180);
    expect(parseLength('2180 mm', 'metric')).toBeCloseTo(2180);
  });
  it('uses the default unit for bare numbers', () => {
    expect(parseLength('7', 'imperial')).toBeCloseTo(2133.6);
    expect(parseLength('7', 'metric')).toBeCloseTo(70);
  });
  it('rejects invalid input', () => {
    for (const s of ['', '0', '-3 ft', 'abc', '13 m']) {
      expect(parseLength(s, 'imperial')).toBeNull();
    }
  });
});

describe('formatLength', () => {
  it('formats', () => {
    expect(formatLength(2184.4, 'imperial')).toBe('7\' 2"');
    expect(formatLength(2180, 'metric')).toBe('218 cm');
    expect(formatLength(64, 'metric')).toBe('6.4 cm');
    expect(formatLength(1828.8, 'imperial')).toBe('6\' 0"');
    expect(formatLength(3043, 'imperial')).toBe('10\' 0"');
  });
  it('formatBoth', () => {
    expect(formatBoth(2184.4)).toBe('7\' 2" · 218 cm');
  });
});
