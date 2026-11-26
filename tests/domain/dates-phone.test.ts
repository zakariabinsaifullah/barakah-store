import { describe, expect, it } from 'vitest';
import {
  addDays,
  daysBetween,
  dhakaDateOf,
  formatDate,
  formatMonthYear,
  isValidYmd,
  parseExpiryInput,
  toDhakaIso,
  todayDhaka,
  WEEK_ORDER,
  weekdayOf,
} from '@/domain/dates';
import { banglaDate, banglaMonthName, hijriDate, hijriMonthName } from '@/domain/calendars';
import { isValidPhone, normalisePhone, telLink, whatsappLink } from '@/domain/phone';

describe('Asia/Dhaka dates', () => {
  it('uses Dhaka for "today" whatever the PC timezone is', () => {
    // 17:59 UTC = 23:59 in Dhaka → still the 26th
    expect(todayDhaka(new Date('2026-11-26T17:59:59Z'))).toBe('2026-11-26');
    // 18:00 UTC = 00:00 in Dhaka → already the 27th
    expect(todayDhaka(new Date('2026-11-26T18:00:00Z'))).toBe('2026-11-27');
    // 23:30 Dhaka on new year's eve is still the old year
    expect(todayDhaka(new Date('2026-12-31T17:30:00Z'))).toBe('2026-12-31');
    expect(todayDhaka(new Date('2026-12-31T18:30:00Z'))).toBe('2027-01-01');
  });

  it('writes sortable timestamps with the +06:00 offset', () => {
    const iso = toDhakaIso(new Date('2026-11-26T08:05:09.123Z'));
    expect(iso).toBe('2026-11-26T14:05:09.123+06:00');
    expect(Date.parse(iso)).toBe(Date.parse('2026-11-26T08:05:09.123Z'));
    expect(toDhakaIso(new Date(1000)) < toDhakaIso(new Date(2000))).toBe(true);
    expect(dhakaDateOf('2026-11-26T19:00:00Z')).toBe('2026-11-27');
    expect(dhakaDateOf(iso)).toBe('2026-11-26');
  });

  it('does date arithmetic', () => {
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2026-01-01', -1)).toBe('2025-12-31');
    expect(daysBetween('2026-11-26', '2026-12-03')).toBe(7);
    expect(daysBetween('2026-12-03', '2026-11-26')).toBe(-7);
    expect(isValidYmd('2026-02-30')).toBe(false);
    expect(isValidYmd('2026-2-3')).toBe(false);
  });

  it('knows weekdays and starts the week on Saturday', () => {
    expect(weekdayOf('2026-11-26')).toBe(4); // Thursday
    expect(weekdayOf('2026-11-28')).toBe(6); // Saturday
    expect(WEEK_ORDER[0]).toBe(6);
    expect(WEEK_ORDER[6]).toBe(5);
  });

  it('reads expiry as printed on the pack', () => {
    expect(parseExpiryInput('08/2027')).toBe('2027-08-31');
    expect(parseExpiryInput('০২/২০২৮')).toBe('2028-02-29');
    expect(parseExpiryInput('2/27')).toBe('2027-02-28');
    expect(parseExpiryInput('02-2027')).toBe('2027-02-28');
    expect(parseExpiryInput('2027-08-15')).toBe('2027-08-15');
    expect(parseExpiryInput('15/08/2027')).toBe('2027-08-15');
    expect(parseExpiryInput('13/2027')).toBeNull();
    expect(parseExpiryInput('2027-02-30')).toBeNull();
    expect(parseExpiryInput('soon')).toBeNull();
    expect(parseExpiryInput('')).toBeNull();
  });

  it('formats dates in Bangla and English', () => {
    expect(formatDate('2026-11-26', 'bn')).toBe('২৬ নভেম্বর ২০২৬');
    expect(formatDate('2026-11-26', 'en')).toBe('26 Nov 2026');
    expect(formatDate('2026-11-06', 'bn', 'en')).toBe('6 নভেম্বর 2026');
    expect(formatMonthYear('2027-08-31')).toBe('০৮/২০২৭');
  });
});

describe('Bangla and Hijri calendars', () => {
  const bangla = (ymd: string) => {
    const d = banglaDate(ymd);
    return `${d.day} ${banglaMonthName(d.month, 'bn')} ${d.year}`;
  };
  it('follows the Bangladesh Bangla calendar', () => {
    expect(bangla('2026-04-14')).toBe('1 বৈশাখ 1433'); // Pohela Boishakh
    expect(bangla('2026-04-13')).toBe('30 চৈত্র 1432');
    expect(bangla('2026-11-26')).toBe('11 অগ্রহায়ণ 1433');
    expect(bangla('2026-12-16')).toBe('1 পৌষ 1433'); // Victory Day
    expect(bangla('2027-02-21')).toBe('8 ফাল্গুন 1433'); // Language Day
    expect(bangla('2027-03-14')).toBe('29 ফাল্গুন 1433'); // 29 days in an ordinary year
    expect(bangla('2027-03-15')).toBe('1 চৈত্র 1433');
    expect(bangla('2028-03-14')).toBe('30 ফাল্গুন 1434'); // 30 days when February is a leap month
    expect(bangla('2028-03-15')).toBe('1 চৈত্র 1434');
  });
  it('gives the Hijri date and lets it be moved a day for the local moon sighting', () => {
    const d = hijriDate('2026-11-26');
    expect(d.year).toBe(1448);
    expect(hijriMonthName(d.month, 'bn')).toBe('জমাদিউস সানি');
    expect(d.day).toBeGreaterThanOrEqual(13);
    expect(d.day).toBeLessThanOrEqual(18);
    expect(hijriDate('2026-11-26', -1).day).toBe(d.day - 1);
    expect(hijriDate('2026-11-26', 1).day).toBe(d.day + 1);
  });
});

describe('phone', () => {
  it('normalises every common way of writing a number', () => {
    for (const input of [
      '01712345678',
      '+8801712345678',
      '8801712345678',
      '০১৭১২৩৪৫৬৭৮',
      '017 1234-5678',
      '1712345678',
      '008801712345678',
    ]) {
      expect(normalisePhone(input), input).toBe('01712345678');
    }
  });

  it('rejects wrong numbers', () => {
    for (const bad of ['', '0171234567', '017123456789', '01212345678', '02712345678', 'abc']) {
      expect(isValidPhone(bad), bad).toBe(false);
    }
  });

  it('builds WhatsApp and call links', () => {
    expect(whatsappLink('০১৭১২৩৪৫৬৭৮')).toBe('https://wa.me/8801712345678');
    expect(whatsappLink('01712345678', 'বাকি ৳৫০০')).toBe(
      `https://wa.me/8801712345678?text=${encodeURIComponent('বাকি ৳৫০০')}`,
    );
    expect(whatsappLink('123')).toBeNull();
    expect(telLink('01712345678')).toBe('tel:+8801712345678');
  });
});
