/** Display settings stored per device in app_settings. Defaults follow PLAN §15. */
import type { DigitMode } from '@/domain/digits';

export type Language = 'bn' | 'en';
export type FontChoice = 'noto-sans' | 'hind-siliguri' | 'noto-serif' | 'system';
export type FontSize = 14 | 15 | 16 | 18 | 20;
export type Theme = 'light' | 'dark';

export interface DisplaySettings {
  language: Language;
  font: FontChoice;
  fontSize: FontSize;
  digits: DigitMode;
  theme: Theme;
  /** Days added to the Hijri date so it matches the local moon sighting (−2 … +2). */
  hijriOffset: number;
}

export const DEFAULT_DISPLAY: DisplaySettings = {
  language: 'bn',
  font: 'noto-serif',
  fontSize: 15,
  digits: 'bn',
  theme: 'light',
  // The moon is sighted locally in Bangladesh, usually a day after the calculated calendar.
  hijriOffset: -1,
};

export const FONT_CHOICES: FontChoice[] = ['noto-sans', 'hind-siliguri', 'noto-serif', 'system'];
export const HIJRI_OFFSETS = [-2, -1, 0, 1, 2];
export const FONT_SIZES: FontSize[] = [14, 15, 16, 18, 20];

/** CSS font-family for each choice. All named fonts are bundled; nothing loads from the internet. */
export const FONT_FAMILY: Record<FontChoice, string> = {
  'noto-sans': '"Noto Sans Bengali", sans-serif',
  'hind-siliguri': '"Hind Siliguri", sans-serif',
  'noto-serif': '"Noto Serif Bengali", serif',
  // The OS picks its own Bangla font (Windows: Nirmala UI, macOS: Kohinoor Bangla).
  system: 'system-ui, "Nirmala UI", "Kohinoor Bangla", "Noto Sans Bengali", sans-serif',
};

function oneOf<T>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

export function parseDisplaySettings(raw: Record<string, string | undefined>): DisplaySettings {
  return {
    language: oneOf(raw.language, ['bn', 'en'] as const, DEFAULT_DISPLAY.language),
    font: oneOf(raw.font, FONT_CHOICES, DEFAULT_DISPLAY.font),
    fontSize: oneOf(Number(raw.font_size), FONT_SIZES, DEFAULT_DISPLAY.fontSize),
    digits: oneOf(raw.digits, ['bn', 'en'] as const, DEFAULT_DISPLAY.digits),
    theme: oneOf(raw.theme, ['light', 'dark'] as const, DEFAULT_DISPLAY.theme),
    hijriOffset: oneOf(Number(raw.hijri_offset), HIJRI_OFFSETS, DEFAULT_DISPLAY.hijriOffset),
  };
}

export function displaySettingsToRows(s: DisplaySettings): Record<string, string> {
  return {
    language: s.language,
    font: s.font,
    font_size: String(s.fontSize),
    digits: s.digits,
    theme: s.theme,
    hijri_offset: String(s.hijriOffset),
  };
}

// ───────── sale settings (per device) ─────────

export type MemoSize = '80mm' | 'a5';

export interface SaleSettings {
  /** "মোট টাকা রাউন্ড করুন": round the sale total to whole taka. */
  roundToTaka: boolean;
  /** "মেয়াদোত্তীর্ণ বিক্রি ব্লক করুন": expired stock can never be sold. */
  blockExpired: boolean;
  memoSize: MemoSize;
  /** WhatsApp reminder text with {name}, {shop} and {balance}. */
  whatsappTemplate: string;
}

export const DEFAULT_WHATSAPP_TEMPLATE =
  'আসসালামু আলাইকুম {name}, {shop} এ আপনার বাকি {balance} টাকা। সুবিধামতো পরিশোধ করার অনুরোধ রইল। ধন্যবাদ।';

export function parseSaleSettings(raw: Record<string, string | undefined>): SaleSettings {
  return {
    roundToTaka: raw.invoice_round_to_taka !== '0',
    blockExpired: raw.block_expired_sale !== '0',
    memoSize: oneOf(raw.memo_size, ['80mm', 'a5'] as const, '80mm'),
    whatsappTemplate: raw.whatsapp_template?.trim() || DEFAULT_WHATSAPP_TEMPLATE,
  };
}

export function saleSettingsToRows(s: SaleSettings): Record<string, string> {
  return {
    invoice_round_to_taka: s.roundToTaka ? '1' : '0',
    block_expired_sale: s.blockExpired ? '1' : '0',
    memo_size: s.memoSize,
    whatsapp_template: s.whatsappTemplate,
  };
}

export function fillWhatsappTemplate(
  template: string,
  values: { name: string; shop: string; balance: string },
): string {
  return template
    .replaceAll('{name}', values.name)
    .replaceAll('{shop}', values.shop)
    .replaceAll('{balance}', values.balance);
}
