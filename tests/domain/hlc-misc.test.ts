import { spokenProduct } from '@/domain/voice';
import { describe, expect, it } from 'vitest';
import { compareHlc, formatHlc, Hlc, parseHlc } from '@/domain/hlc';
import { newId } from '@/domain/ids';
import { formatQty, toBaseUnits } from '@/domain/qty';
import { soundKeys, soundPattern, soundText } from '@/domain/phonetic';
import { groupNumber, lastFour, spokenNumber } from '@/domain/numberSpeak';
import {
  buildDialCode,
  dialQrText,
  highlightSms,
  isValidDialTemplate,
  isValidMenuCode,
  mfsDialTemplate,
  parseSms,
} from '@/domain/smsParse';
import { buildSearchText, likePattern, normaliseSearch } from '@/domain/search';
import { parseDisplaySettings } from '@/config/settings';
import bn from '@/i18n/bn.json';
import en from '@/i18n/en.json';

describe('hlc', () => {
  it('formats sortable stamps', () => {
    const a = formatHlc(1795000000000, 0, 'dev-a');
    expect(a).toBe('1795000000000:0000:dev-a');
    expect(parseHlc(a)).toEqual({ pt: 1795000000000, counter: 0, deviceId: 'dev-a' });
    expect(compareHlc(formatHlc(5, 35, 'a'), formatHlc(5, 36, 'a'))).toBe(-1); // 000z < 0010
    expect(compareHlc(formatHlc(999, 9, 'z'), formatHlc(1000, 0, 'a'))).toBe(-1);
    expect(() => parseHlc('nonsense')).toThrow();
  });

  it('always moves forward, even when the PC clock stands still or goes back', () => {
    let wall = 1795000000000;
    const clock = new Hlc('dev-a', null, () => wall);
    const s1 = clock.now();
    const s2 = clock.now();
    wall -= 60_000; // clock set back one minute
    const s3 = clock.now();
    wall += 120_000;
    const s4 = clock.now();
    expect([s1, s2, s3, s4]).toEqual([...[s1, s2, s3, s4]].sort());
    expect(new Set([s1, s2, s3, s4]).size).toBe(4);
    expect(parseHlc(s4)).toMatchObject({ pt: 1795000060000, counter: 0 });
  });

  it('jumps ahead after seeing a newer stamp from another device', () => {
    const wall = 1795000000000;
    const clock = new Hlc('dev-a', null, () => wall);
    const remote = formatHlc(wall + 5000, 7, 'dev-b');
    clock.receive(remote);
    const next = clock.now();
    expect(compareHlc(next, remote)).toBe(1);
    clock.receive(formatHlc(wall - 5000, 0, 'dev-b')); // older: ignored
    expect(compareHlc(clock.now(), next)).toBe(1);
  });

  it('continues from the saved stamp after a restart', () => {
    const first = new Hlc('dev-a', null, () => 2000000000000);
    const last = first.now();
    const restarted = new Hlc('dev-a', last, () => 1000000000000); // clock now wrong
    expect(compareHlc(restarted.now(), last)).toBe(1);
  });

  it('rolls the counter over into the time part', () => {
    const clock = new Hlc('d', formatHlc(1000000000000, 36 ** 4 - 1, 'd'), () => 0);
    expect(clock.now()).toBe(formatHlc(1000000000001, 0, 'd'));
  });
});

describe('ids', () => {
  it('makes time-ordered UUID v7', () => {
    const a = newId();
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    const ids = Array.from({ length: 200 }, () => newId());
    expect(new Set(ids).size).toBe(200);
    expect([...ids].sort()).toEqual(ids);
  });
});

describe('formatQty', () => {
  const strip = { unitsPerPack: 10, baseLabel: 'পিস', packLabel: 'পাতা' };
  it('shows packs and loose pieces', () => {
    expect(formatQty(53, strip)).toBe('৫ পাতা ৩ পিস');
    expect(formatQty(50, strip)).toBe('৫ পাতা');
    expect(formatQty(3, strip)).toBe('৩ পিস');
    expect(formatQty(0, strip)).toBe('০ পিস');
    expect(formatQty(-13, strip)).toBe('-১ পাতা ৩ পিস');
    expect(formatQty(53, strip, 'en')).toBe('5 পাতা 3 পিস');
  });
  it('shows plain units when there is no pack', () => {
    expect(formatQty(12, { unitsPerPack: 1, baseLabel: 'পিস' })).toBe('১২ পিস');
    expect(formatQty(3, { unitsPerPack: 1, baseLabel: 'বোতল', packLabel: null })).toBe('৩ বোতল');
    expect(() => formatQty(1.5, strip)).toThrow();
  });
  it('converts packs to base units', () => {
    expect(toBaseUnits(5, 3, 10)).toBe(53);
  });
});

describe('search', () => {
  it('normalises text for searching', () => {
    expect(normaliseSearch('  Napa   ৫০০ MG ')).toBe('napa 500 mg');
    expect(buildSearchText('Napa', 'নাপা', null, '', '500 mg')).toBe('napa নাপা 500 mg');
    expect(likePattern('50%_')).toBe('%50\\%\\_%');
  });
});

describe('search by sound', () => {
  it('gives Bangla and English spellings the same key', () => {
    const pairs: [string, string][] = [
      ['Napa', 'নাপা'],
      ['Paracetamol', 'প্যারাসিটামল'],
      ['Azicin', 'আজিসিন'],
      ['Seclo', 'সেকলো'],
      ['Cerelac', 'সেরেলাক'],
      ['Square', 'স্কয়ার'],
      ['Beximco', 'বেক্সিমকো'],
      ['Incepta', 'ইনসেপ্টা'],
      ['Hasan Sarkar', 'হাসান সরকার'],
      ['Rahim Uddin', 'রহিম উদ্দিন'],
      ['Mohammad Rasel', 'মোহাম্মদ রাসেল'],
      ['Rokeya', 'রোকেয়া'],
      ['Anwar', 'আনোয়ার'],
      ['Swapan', 'স্বপন'],
    ];
    for (const [en, bn] of pairs) expect(soundKeys(bn), `${en} / ${bn}`).toEqual(soundKeys(en));
    expect(soundKeys('Napa')).not.toEqual(soundKeys('Nipro'));
  });
  it('matches from the start of a word and ignores terms that are too short', () => {
    expect(soundText('হাসান সরকার')).toBe(' hsn srkr');
    expect(soundPattern('sarkar')).toBe('% srkr%');
    expect(soundPattern('হাসান সর')).toBe('% hsn sr%');
    expect(soundPattern('না')).toBeNull();
  });
});

describe('sms reading and dial codes', () => {
  it('writes the QR text the helper app scans', () => {
    expect(dialQrText('01712345678', '*123*01712345678*50*', 'Tk 50 · Recharge · GP')).toBe(
      'BKS1|01712345678|*123*01712345678*50*|Tk 50 · Recharge · GP',
    );
    // No code yet, and a label that would break the format.
    expect(dialQrText('01712345678', null, 'a|b\nc')).toBe('BKS1|01712345678||a b c');
  });

  it('finds the menu code to dial for a mobile-banking wallet', () => {
    // The shop's own code wins; otherwise the provider's usual one; unknown providers have none.
    expect(mfsDialTemplate('bkash', null)).toBe('*247#');
    expect(mfsDialTemplate('nagad', '')).toBe('*167#');
    expect(mfsDialTemplate('bkash', ' *247*1# ')).toBe('*247*1#');
    expect(mfsDialTemplate('cellfin', null)).toBeNull();
    expect(buildDialCode('*247#', '01712345678', 50000)).toEqual({
      code: '*247#',
      needsPin: false,
    });
    for (const ok of ['*247#', '*322#', '*247*{number}*{amount}#'])
      expect(isValidMenuCode(ok)).toBe(true);
    for (const bad of ['247', 'tel:*247#', '*247# x', '01712345678']) {
      expect(isValidMenuCode(bad)).toBe(false);
    }
  });

  it('marks the amount, number, balance and TrxID without changing the message', () => {
    const body =
      'Cash In Tk 1,500.00 to 01811111111 successful. Fee Tk 5.00. Balance Tk 48,500.00. TrxID 9AB12CD3EF at 28/11/2026';
    const parts = highlightSms(body);
    expect(parts.map((p) => p.text).join('')).toBe(body);
    expect(parts.filter((p) => p.kind).map((p) => [p.kind, p.text])).toEqual([
      ['amount', 'Tk 1,500.00'],
      ['phone', '01811111111'],
      ['fee', 'Tk 5.00'],
      ['balance', 'Tk 48,500.00'],
      ['trx', '9AB12CD3EF'],
    ]);
    // Bangla digits and the Bangla word order; "Recharge" is not a charge.
    expect(
      highlightSms('Recharge ৫০ টাকা ০১৭১১১১১১১১ নম্বরে সফল। ব্যালেন্স ৳ ৪,৯৫০')
        .filter((p) => p.kind)
        .map((p) => [p.kind, p.text]),
    ).toEqual([
      ['amount', '৫০ টাকা'],
      ['phone', '০১৭১১১১১১১১'],
      ['balance', '৳ ৪,৯৫০'],
    ]);
    expect(highlightSms('কাল দোকানে আসব')).toEqual([{ text: 'কাল দোকানে আসব' }]);
  });

  // These messages are made up in the usual style; real wording differs by provider and changes.
  it('picks out what it recognises and leaves the rest empty', () => {
    expect(
      parseSms(
        'bKash',
        'Cash In Tk 1,500.00 to 01811111111 successful. Fee Tk 0.00. Balance Tk 48,500.00. TrxID 9AB12CD3EF at 28/11/2026 13:05',
      ),
    ).toEqual({
      provider: 'bkash',
      kind: 'cash_in',
      amount: 150_000,
      phone: '01811111111',
      trxId: '9AB12CD3EF',
      balance: 4_850_000,
      fee: 0,
    });
    expect(
      parseSms(
        'NAGAD',
        'Cash Out Received. Amount: Tk 2000 Customer: 01911111111 TxnID: 71ABCDEF Balance: Tk 12,000.50',
      ),
    ).toMatchObject({
      provider: 'nagad',
      kind: 'cash_out',
      amount: 200_000,
      phone: '01911111111',
      trxId: '71ABCDEF',
      balance: 1_200_050,
    });
    // "Recharge" contains "charge": that is the amount, not a fee.
    expect(
      parseSms('', 'Recharge Tk 50 to 01712345678 successful. Your balance is Tk 4,950.00'),
    ).toMatchObject({ kind: 'recharge', amount: 5000, fee: null, balance: 495_000 });
    expect(parseSms('', 'রিচার্জ সফল হয়েছে। ০১৭১১১১১১১১ নম্বরে ৳ ৫০')).toMatchObject({
      kind: 'recharge',
      amount: 5000,
      phone: '01711111111',
    });
    expect(parseSms('', 'hello there')).toEqual({
      provider: null,
      kind: null,
      amount: null,
      phone: null,
      trxId: null,
      balance: null,
      fee: null,
    });
  });
  it('fills a recharge code and never includes the PIN', () => {
    expect(isValidDialTemplate('*123*{number}*{amount}*{pin}#')).toBe(true);
    expect(isValidDialTemplate('*123*{number}#')).toBe(false); // no amount
    expect(isValidDialTemplate('call {number} {amount}')).toBe(false);
    expect(buildDialCode('*123*{number}*{amount}*{pin}#', '01711111111', 5000)).toEqual({
      code: '*123*01711111111*50*',
      needsPin: true,
    });
    expect(buildDialCode('*123*{number}*{amount}#', '01711111111', 10_000)).toEqual({
      code: '*123*01711111111*100#',
      needsPin: false,
    });
  });
});

describe('showing and saying a number', () => {
  it('groups the digits and spells them out one by one', () => {
    expect(groupNumber('01712345678')).toEqual(['017', '1234', '5678']);
    expect(groupNumber('0171')).toEqual(['017', '1']);
    expect(spokenNumber('01712345678', 'en')).toBe(
      'zero one seven, one two three four, five six seven eight',
    );
    expect(spokenNumber('01712345678', 'bn')).toBe('শূন্য এক সাত, এক দুই তিন চার, পাঁচ ছয় সাত আট');
    expect(lastFour('01712345678')).toBe('5678');
  });
});

describe('settings and translations', () => {
  it('falls back to the decided defaults', () => {
    expect(parseDisplaySettings({})).toEqual({
      language: 'bn',
      font: 'noto-serif',
      fontSize: 15,
      digits: 'bn',
      theme: 'light',
      hijriOffset: -1,
    });
    expect(
      parseDisplaySettings({
        language: 'en',
        font: 'system',
        font_size: '20',
        digits: 'en',
        theme: 'dark',
      }),
    ).toEqual({
      language: 'en',
      font: 'system',
      fontSize: 20,
      digits: 'en',
      theme: 'dark',
      hijriOffset: -1,
    });
    expect(parseDisplaySettings({ language: 'fr', font_size: '17' }).fontSize).toBe(15);
  });

  it('has exactly the same keys in Bangla and English', () => {
    const keys = (o: object, prefix = ''): string[] =>
      Object.entries(o).flatMap(([k, v]) =>
        typeof v === 'object' && v !== null ? keys(v, `${prefix}${k}.`) : [`${prefix}${k}`],
      );
    expect(keys(bn).sort()).toEqual(keys(en).sort());
    const empty = [...keys(bn), ...keys(en)].length === 0;
    expect(empty).toBe(false);
  });
});

describe('spoken words for the product search', () => {
  it('keeps the product and drops numbers, units and filler', () => {
    expect(spokenProduct('নাপা দুই পাতা দাও')).toBe('নাপা');
    expect(spokenProduct('মসুর ডাল দেড় কেজি')).toBe('মসুর ডাল');
    expect(spokenProduct('Napa Extra 2 strips please')).toBe('napa extra');
    expect(spokenProduct('সয়াবিন তেল ৫০০ মিলি।')).toBe('সয়াবিন তেল');
    expect(spokenProduct('দুই পাতা দাও')).toBe('');
  });
});
