/**
 * Reads a mobile-banking or recharge confirmation SMS and suggests what it says. Pure logic.
 *
 * The wording of these messages belongs to the providers and changes, so this only picks out
 * what it recognises (an amount, a number, a TrxID, a balance, a kind) and leaves the rest
 * empty. A person always checks the suggestion before anything is saved.
 */
import { toEnglishDigits } from './digits';
import { toPaisa } from './money';
import { normalisePhone } from './phone';

export type SmsKind = 'cash_in' | 'cash_out' | 'send_money' | 'commission' | 'recharge';

export interface ParsedSms {
  /** Mobile-banking provider key (bkash, nagad, …) when the message names one. */
  provider: string | null;
  kind: SmsKind | null;
  /** Paisa. */
  amount: number | null;
  phone: string | null;
  trxId: string | null;
  /** The wallet or account balance the message states, in paisa. */
  balance: number | null;
  fee: number | null;
}

const PROVIDERS: [key: string, pattern: RegExp][] = [
  ['bkash', /bkash|বিকাশ/i],
  ['nagad', /nagad|নগদ/i],
  ['rocket', /rocket|dbbl|রকেট/i],
  ['upay', /upay|উপায়/i],
  ['surecash', /surecash/i],
  ['mcash', /mcash/i],
  ['mycash', /mycash/i],
  ['okwallet', /ok\s*wallet/i],
  ['tap', /\btap\b/i],
  ['telecash', /telecash/i],
  ['cellfin', /cellfin/i],
];

const KINDS: [kind: SmsKind, pattern: RegExp][] = [
  ['cash_in', /cash[\s-]*in|ক্যাশ\s*ইন/i],
  ['cash_out', /cash[\s-]*out|ক্যাশ\s*আউট/i],
  ['send_money', /send\s*money|money\s*sent|সেন্ড\s*মানি/i],
  ['commission', /commission|কমিশন/i],
  ['recharge', /recharge|top[\s-]*up|flexiload|easy\s*load|রিচার্জ/i],
];

const MONEY = '(?:tk|bdt|৳|টাকা)\\.?\\s*([\\d,]+(?:\\.\\d{1,2})?)';
// "fee" or "charge" as a word of its own: the "charge" inside "Recharge" is not a fee.
const FEE = `(?:^|[^a-z])(?:fee|charge|ফি|চার্জ)\\s*[:\\-]?\\s*${MONEY}`;
const BALANCE = `(?:balance|ব্যালেন্স)\\s*(?:is)?\\s*[:\\-]?\\s*${MONEY}`;

function money(text: string, pattern: RegExp): number | null {
  const m = pattern.exec(text);
  return m?.[1] ? toPaisa(m[1]) : null;
}

export function parseSms(sender: string, body: string): ParsedSms {
  const text = toEnglishDigits(body).replace(/\s+/g, ' ').trim();
  const both = `${sender} ${text}`;
  const balance = money(text, new RegExp(BALANCE, 'i'));
  const fee = money(text, new RegExp(FEE, 'i'));
  // The transaction amount is the first amount that is not the fee or the balance.
  const rest = text.replace(new RegExp(BALANCE, 'gi'), ' ').replace(new RegExp(FEE, 'gi'), ' ');
  const phone = /(?:\+?88)?(01[3-9]\d{8})(?!\d)/.exec(text);
  const trx = /(?:trx\s*id|txn\s*id|trans(?:action)?\s*id)\s*[:-]?\s*([A-Z0-9]{6,})/i.exec(text);
  return {
    provider: PROVIDERS.find(([, p]) => p.test(both))?.[0] ?? null,
    kind: KINDS.find(([, p]) => p.test(text))?.[0] ?? null,
    amount: money(rest, new RegExp(MONEY, 'i')),
    phone: phone?.[1] ? normalisePhone(phone[1]) : null,
    trxId: trx?.[1] ? trx[1].toUpperCase() : null,
    balance,
    fee,
  };
}

// ───────── the code the phone dials for a recharge ─────────

/** A template needs both placeholders and only what a dialler accepts. */
export function isValidDialTemplate(template: string): boolean {
  const t = template.trim();
  return (
    t.includes('{number}') &&
    t.includes('{amount}') &&
    /^[0-9*#]*(?:\{(?:number|amount|pin)\}[0-9*#]*)+$/.test(t)
  );
}

/**
 * Fills a recharge code such as `*123*{number}*{amount}*{pin}#`.
 * The PIN is never stored: the code stops where `{pin}` begins, and the shopkeeper types the
 * PIN (and what follows it) on the phone.
 */
export function buildDialCode(
  template: string,
  number: string,
  amountPaisa: number,
): { code: string; needsPin: boolean } {
  const filled = template
    .trim()
    .replaceAll('{number}', number)
    .replaceAll('{amount}', String(Math.round(amountPaisa / 100)));
  const at = filled.indexOf('{pin}');
  return at < 0 ? { code: filled, needsPin: false } : { code: filled.slice(0, at), needsPin: true };
}

// ───────── showing a message with its important parts marked ─────────

export type SmsPartKind = 'amount' | 'fee' | 'balance' | 'phone' | 'trx';

export interface SmsPart {
  text: string;
  /** What this piece is; undefined for ordinary words. */
  kind?: SmsPartKind;
}

const D = '[0-9০-৯]';
const NUM = `${D}[0-9০-৯,]*(?:\\.${D}{1,2})?`;
/** "Tk 1,500.00", "৳ ৫০", and the Bangla order "৫০ টাকা". */
const MONEY_ANY = `(?:(?:tk|bdt|৳|টাকা)\\.?\\s*${NUM}|${NUM}\\s*(?:টাকা|taka|tk\\b))`;

/**
 * Splits a message into pieces so the screen can make the parts a shopkeeper looks for stand
 * out: the amount, the mobile number, the balance and the TrxID. The text itself is never
 * changed: joining the pieces gives the message back exactly.
 */
export function highlightSms(body: string): SmsPart[] {
  const marks: { start: number; end: number; kind: SmsPartKind }[] = [];
  const free = (start: number, end: number) => marks.every((m) => end <= m.start || start >= m.end);
  // Earlier rules win where two would mark the same characters.
  const mark = (pattern: RegExp, kind: SmsPartKind, group = 0) => {
    for (const m of body.matchAll(pattern)) {
      const piece = m[group];
      if (piece === undefined || m.index === undefined) continue;
      // The wanted group is always the last thing in the match.
      const start = group === 0 ? m.index : m.index + m[0].length - piece.length;
      if (free(start, start + piece.length)) marks.push({ start, end: start + piece.length, kind });
    }
  };
  mark(/(?:trx\s*id|txn\s*id|trans(?:action)?\s*id)\s*[:-]?\s*([A-Za-z0-9]{6,})/gi, 'trx', 1);
  mark(
    new RegExp(`(?:balance|ব্যালেন্স)\\s*(?:is)?\\s*[:\\-]?\\s*(${MONEY_ANY})`, 'gi'),
    'balance',
    1,
  );
  mark(
    new RegExp(`(?:^|[^a-z])(?:fee|charge|ফি|চার্জ)\\s*[:\\-]?\\s*(${MONEY_ANY})`, 'gi'),
    'fee',
    1,
  );
  mark(new RegExp(`(?:\\+?(?:88|৮৮))?[0০][1১][3-9৩-৯]${D}{8}(?!${D})`, 'g'), 'phone');
  mark(new RegExp(MONEY_ANY, 'gi'), 'amount');

  marks.sort((a, b) => a.start - b.start);
  const parts: SmsPart[] = [];
  let at = 0;
  for (const m of marks) {
    if (m.start > at) parts.push({ text: body.slice(at, m.start) });
    parts.push({ text: body.slice(m.start, m.end), kind: m.kind });
    at = m.end;
  }
  if (at < body.length) parts.push({ text: body.slice(at) });
  return parts;
}

// ───────── the menu code the phone dials for mobile banking ─────────

/**
 * The providers' own menu codes. Mobile banking is done step by step inside that menu (choose
 * cash in, type the number, the amount, the PIN), so unlike a recharge there is no single code
 * that carries the number: the phone opens the menu and shows the number to type.
 */
export const MFS_MENU_CODES: Record<string, string> = {
  bkash: '*247#',
  nagad: '*167#',
  rocket: '*322#',
  upay: '*268#',
};

/** A dial code of the shop's own: `*247#`, or with `{number}` / `{amount}` / `{pin}` in it. */
export function isValidMenuCode(code: string): boolean {
  return /^\*[0-9*#]*(?:\{(?:number|amount|pin)\}[0-9*#]*)*$/.test(code.trim());
}

/** The code to dial for a wallet: the shop's own if one is set, else the provider's usual one. */
export function mfsDialTemplate(provider: string, own: string | null | undefined): string | null {
  return own?.trim() || MFS_MENU_CODES[provider] || null;
}

// ───────── a QR code the helper app can scan ─────────

/**
 * What the QR next to a number holds: the number, the code to dial (may be empty) and a short
 * line saying what it is for. The helper app's scanner reads it and offers "open the dialler"
 * and "copy the number". It works with no Wi-Fi at all: the phone only looks at the screen.
 * Format: `BKS1|<number>|<dial code>|<label>`.
 */
export function dialQrText(number: string, code: string | null, label: string): string {
  const clean = (text: string) => text.replace(/[|\r\n]/g, ' ').trim();
  return ['BKS1', clean(number), clean(code ?? ''), clean(label)].join('|');
}
