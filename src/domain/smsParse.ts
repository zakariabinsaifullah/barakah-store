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
