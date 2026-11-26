import { v7 } from 'uuid';

/** UUID v7: time-ordered and safe to create on any device without a server. */
export function newId(): string {
  return v7();
}
