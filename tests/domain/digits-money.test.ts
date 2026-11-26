import { describe, expect, it } from 'vitest';
import { parseIntLoose, toBanglaDigits, toEnglishDigits } from '@/domain/digits';
import { formatTaka, lineTotal, mulDiv, paisaToInput, roundToTaka, toPaisa } from '@/domain/money';

describe('digits', () => {
  it('converts both ways', () => {
    expect(toEnglishDigits('০১৭১২৩৪৫৬৭৮')).toBe('01712345678');
    expect(toBanglaDigits('Napa 500')).toBe('Napa ৫০০');
    expect(toEnglishDigits(toBanglaDigits('0123456789'))).toBe('0123456789');
  });

  it('parses whole numbers in either script', () => {
    expect(parseIntLoose('১২')).toBe(12);
    expect(parseIntLoose(' 1,200 ')).toBe(1200);
    expect(parseIntLoose('১2')).toBe(12);
    expect(parseIntLoose('')).toBeNull();
    expect(parseIntLoose('12.5')).toBeNull();
    expect(parseIntLoose('abc')).toBeNull();
    expect(parseIntLoose('-5')).toBeNull();
    expect(parseIntLoose('-৫', { allowNegative: true })).toBe(-5);
  });
});

describe('toPaisa', () => {
  it('accepts Bangla and English digits', () => {
    expect(toPaisa('12')).toBe(1200);
    expect(toPaisa('১২.৫০')).toBe(1250);
    expect(toPaisa('12.5')).toBe(1250);
    expect(toPaisa('.5')).toBe(50);
    expect(toPaisa('৳ ১,২৩,৪৫৬.৫০')).toBe(12345650);
    expect(toPaisa('0')).toBe(0);
    expect(toPaisa('10.20')).toBe(1020);
  });

  it('rejects bad input instead of guessing', () => {
    for (const bad of ['', '.', 'abc', '12.345', '1.2.3', '12টাকা', '-5']) {
      expect(toPaisa(bad), bad).toBeNull();
    }
    expect(toPaisa('-5', { allowNegative: true })).toBe(-500);
  });

  it('never uses floating point', () => {
    // 0.1 + 0.2 style traps
    expect(toPaisa('0.29')).toBe(29);
    expect(toPaisa('1.15')).toBe(115);
    expect(toPaisa('8.03')).toBe(803);
  });
});

describe('formatTaka', () => {
  it('uses lakh grouping and hides .00', () => {
    expect(formatTaka(12345650, 'bn')).toBe('৳১,২৩,৪৫৬.৫০');
    expect(formatTaka(12345650, 'en')).toBe('৳1,23,456.50');
    expect(formatTaka(120000, 'bn')).toBe('৳১,২০০');
    expect(formatTaka(0, 'bn')).toBe('৳০');
    expect(formatTaka(5, 'en')).toBe('৳0.05');
    expect(formatTaka(99999, 'en')).toBe('৳999.99');
    expect(formatTaka(100000000000, 'en')).toBe('৳1,00,00,00,000');
    expect(formatTaka(-150050, 'en')).toBe('-৳1,500.50');
    expect(formatTaka(1200, 'en', { symbol: false })).toBe('12');
  });

  it('round-trips through the input box', () => {
    for (const p of [0, 5, 50, 1200, 1250, 12345650]) {
      expect(toPaisa(paisaToInput(p))).toBe(p);
      expect(toPaisa(paisaToInput(p, 'bn'))).toBe(p);
    }
    expect(paisaToInput(1250)).toBe('12.50');
    expect(paisaToInput(1200)).toBe('12');
  });

  it('refuses non-integers', () => {
    expect(() => formatTaka(12.5)).toThrow();
  });
});

describe('mulDiv and rounding', () => {
  it('rounds half up', () => {
    expect(mulDiv(1, 1, 2)).toBe(1);
    expect(mulDiv(1, 1, 3)).toBe(0);
    expect(mulDiv(2, 1, 3)).toBe(1);
    expect(mulDiv(-1, 1, 2)).toBe(-1);
    expect(mulDiv(0, 5, 3)).toBe(0);
    expect(() => mulDiv(1, 1, 0)).toThrow();
    expect(() => mulDiv(1.5, 1, 1)).toThrow();
  });

  it('prices loose tablets from the strip price', () => {
    // Strip of 10 at ৳12 → 3 tablets = ৳3.60
    expect(lineTotal(3, 1200, 10)).toBe(360);
    // Strip of 10 at ৳25.05 → 1 tablet = 250.5 paisa → 251
    expect(lineTotal(1, 2505, 10)).toBe(251);
    // 7 tablets from a strip of 14 at ৳99.99
    expect(lineTotal(7, 9999, 14)).toBe(5000);
    // big numbers stay exact
    expect(mulDiv(9_000_000_000, 1_000_000, 1_000_000)).toBe(9_000_000_000);
  });

  it('rounds totals to whole taka and reports the difference', () => {
    expect(roundToTaka(12349)).toEqual({ total: 12300, roundOff: -49 });
    expect(roundToTaka(12350)).toEqual({ total: 12400, roundOff: 50 });
    expect(roundToTaka(12300)).toEqual({ total: 12300, roundOff: 0 });
    expect(roundToTaka(0)).toEqual({ total: 0, roundOff: 0 });
  });
});
