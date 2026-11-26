import { toEnglishDigits } from './digits';

/** One term or field: lowercase, English digits, single spaces. */
export function normaliseSearch(text: string): string {
  return toEnglishDigits(text).normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Builds the `search_text` column from several fields (empty ones are skipped). */
export function buildSearchText(...fields: (string | null | undefined)[]): string {
  return fields
    .map((f) => (f ? normaliseSearch(f) : ''))
    .filter(Boolean)
    .join(' ');
}

/** Escapes a term for `LIKE ? ESCAPE '\'`. */
export function likePattern(term: string): string {
  return `%${normaliseSearch(term).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}
