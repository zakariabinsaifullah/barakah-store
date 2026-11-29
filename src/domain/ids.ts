import { v5, v7 } from 'uuid';

/** UUID v7: time-ordered and safe to create on any device without a server. */
export function newId(): string {
  return v7();
}

const DERIVED_NAMESPACE = '6f1d2c5e-8a43-4b7e-9c10-3e5a7b9d2f41';

/**
 * A fixed id worked out from another row's id. Used for rows that may exist only once per
 * original (the reversal of a void, for example): two computers that do the same thing while
 * offline create the SAME row, so after sync it counts once, not twice.
 */
export function derivedId(base: string, tag: string): string {
  return v5(`${base}:${tag}`, DERIVED_NAMESPACE);
}
