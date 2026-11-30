/**
 * Sound keys, so a search works whichever script it is typed in: "নাপা" and "Napa" both
 * become "np", "হাসান" and "Hasan" both become "hsn". Pure logic.
 *
 * Bangla is spelled out in Latin letters, Latin spelling is simplified (ph→f, ck→k, …),
 * then the vowels people spell differently (a, o) are dropped. It is deliberately loose:
 * it is only used in addition to the exact match, never instead of it.
 */
import { normaliseSearch } from './search';

// 'C' stands for the "ch" sound until the end, so it is not mistaken for a Latin c.
const CONSONANTS: Record<string, string> = {
  ক: 'k', খ: 'k', গ: 'g', ঘ: 'g', ঙ: 'n', চ: 'C', ছ: 'C', জ: 'j', ঝ: 'j', ঞ: 'n',
  ট: 't', ঠ: 't', ড: 'd', ঢ: 'd', ণ: 'n', ত: 't', থ: 't', দ: 'd', ধ: 'd', ন: 'n',
  প: 'p', ফ: 'f', ব: 'b', ভ: 'b', ম: 'm', য: 'j', র: 'r', ল: 'l', শ: 's', ষ: 's',
  স: 's', হ: 'h', ড়: 'r', ঢ়: 'r', য়: '',
}; // prettier-ignore
const VOWELS: Record<string, string> = {
  অ: 'o', আ: 'a', ই: 'i', ঈ: 'i', উ: 'u', ঊ: 'u', ঋ: 'ri', এ: 'e', ঐ: 'oi', ও: 'o', ঔ: 'u',
  'া': 'a', 'ি': 'i', 'ী': 'i', 'ু': 'u', 'ূ': 'u', 'ৃ': 'ri', 'ে': 'e', 'ৈ': 'oi', 'ো': 'o', 'ৌ': 'u',
}; // prettier-ignore
const OTHER: Record<string, string> = { ৎ: 't', 'ং': 'n', 'ঃ': '', 'ঁ': '' };
const HASANTA = '্';
const NUKTA = '়';
const SIGN = /[া-ৌ]/;

/** Bangla letters spelled in Latin; other characters pass through. */
function spellBangla(word: string): string {
  let out = '';
  for (let i = 0; i < word.length; i++) {
    const ch = word[i] as string;
    if (ch in CONSONANTS) {
      let sound = CONSONANTS[ch] as string;
      if (word[i + 1] === NUKTA) {
        // য় is a glide, ড় and ঢ় sound like r.
        sound = ch === 'য' ? '' : ch === 'ড' || ch === 'ঢ' ? 'r' : sound;
        i += 1;
      }
      out += sound;
      const next = word[i + 1] ?? '';
      if (next === HASANTA) {
        i += 1;
        // ্য (as in ম্যাক্স) only colours the vowel; ্ব (as in স্বপন) is silent, except in ম্ব.
        const joined = word[i + 1];
        if (joined === 'য' && word[i + 2] !== NUKTA) i += 1;
        else if (joined === 'ব' && ch !== 'ম') i += 1;
      } else if (!SIGN.test(next)) {
        out += 'o'; // the vowel every bare consonant carries
      }
    } else if (ch in VOWELS) out += VOWELS[ch];
    else if (ch in OTHER) out += OTHER[ch];
    else out += ch;
  }
  return out;
}

/** Latin spelling reduced to how it sounds. */
function simplifyLatin(word: string): string {
  return (
    (word.length > 3 ? word.replace(/e$/, '') : word)
      .replace(/chh|ch/g, 'C')
      .replace(/sh/g, 's')
      .replace(/kh|ck/g, 'k')
      .replace(/gh/g, 'g')
      .replace(/jh/g, 'j')
      .replace(/th/g, 't')
      .replace(/dh/g, 'd')
      .replace(/ph/g, 'f')
      .replace(/bh/g, 'b')
      .replace(/ee/g, 'i')
      .replace(/oo|ou/g, 'u')
      .replace(/qu?/g, 'k')
      .replace(/c(?=[eiy])/g, 's')
      .replace(/c/g, 'k')
      .replace(/x/g, 'ks')
      .replace(/z/g, 'j')
      .replace(/v/g, 'b')
      // w is a glide (Anwar = আনোয়ার, Swapan = স্বপন).
      .replace(/w/g, '')
      .replace(/y/g, 'i')
  );
}

function wordKey(word: string): string {
  // Latin runs are simplified on their own, so Bangla output is never re-read as English.
  const spelled = word
    .split(/([a-z]+)/)
    .map((part, i) => (i % 2 === 1 ? simplifyLatin(part) : spellBangla(part)))
    .join('');
  return spelled
    .toLowerCase()
    .replace(/e/g, 'i')
    .replace(/ng/g, 'n')
    .replace(/(.)\1+/g, '$1')
    .replace(/[ao]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

/** One sound key per word of the text. */
export function soundKeys(text: string): string[] {
  return normaliseSearch(text)
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .map(wordKey)
    .filter(Boolean);
}

/** What is stored for a row: every word's key with a space in front, e.g. " hsn srkr". */
export function soundText(text: string): string {
  return soundKeys(text)
    .map((k) => ` ${k}`)
    .join('');
}

/**
 * A sound key with its vowels taken out as well: "hil" (Wheel) and "huil" (হুইল) are both
 * "hl". English names said or typed in Bangla letters keep their consonants but not their
 * vowels, so this is the match that lets "হুইল পাউডার" find "Wheel Washing Powder".
 * Same as `SKELETON_SQL` applied to a stored `soundText`.
 */
const skeleton = (key: string): string => key.replace(/[iu]/g, '');

/** SQL that turns a stored `soundText` column into its skeleton (see `skeleton`). */
export const SKELETON_SQL = (column: string) => `replace(replace(${column}, 'i', ''), 'u', '')`;

/**
 * LIKE patterns for the loosest match: every word of the term, in any order, must start a
 * word of the skeleton. Words of one consonant are too loose to count and are left out;
 * null when nothing is left.
 */
export function skeletonPatterns(term: string, whole = false): string[] | null {
  const words = [...new Set(soundKeys(term).map(skeleton))].filter((k) => k.length >= 2);
  // `whole`: each word must be a whole word there (matched against the skeleton + ' ').
  return words.length ? words.slice(0, 6).map((k) => (whole ? `% ${k} %` : `% ${k}%`)) : null;
}

/**
 * LIKE pattern for a typed term against `soundText`: its words must start a word there.
 * Null when the term is too short to be worth a loose match (one consonant matches everything).
 */
export function soundPattern(term: string): string | null {
  const keys = soundKeys(term);
  if (keys.join('').length < 2) return null;
  return `% ${keys.join(' ')}%`;
}
