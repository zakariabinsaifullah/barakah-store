/** PIN lock: 4–6 digits, stored only as a salted PBKDF2-SHA256 hash (200,000 rounds). */
import { toEnglishDigits } from './digits';

const ITERATIONS = 200_000;

/** Bangla or English digits → English; null unless it is 4 to 6 digits. */
export function normalisePin(input: string): string | null {
  const pin = toEnglishDigits(input).trim();
  return /^\d{4,6}$/.test(pin) ? pin : null;
}

const toHex = (bytes: Uint8Array) =>
  [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
const fromHex = (hex: string) =>
  new Uint8Array((hex.match(/.{2}/g) ?? []).map((pair) => parseInt(pair, 16)));

async function derive(pin: string, salt: Uint8Array): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations: ITERATIONS },
    key,
    256,
  );
  return toHex(new Uint8Array(bits));
}

export async function hashPin(pin: string): Promise<{ hash: string; salt: string }> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return { hash: await derive(pin, salt), salt: toHex(salt) };
}

export async function verifyPin(input: string, hash: string, salt: string): Promise<boolean> {
  const pin = normalisePin(input);
  if (!pin || !hash || !salt) return false;
  return (await derive(pin, fromHex(salt))) === hash;
}
