/**
 * Firestore's free plan allows 20,000 writes and 50,000 reads a day (the day turns over at
 * midnight Pacific time). The app stops itself well before that and carries on the next day.
 */

export const WRITE_LIMIT = 15_000;
export const READ_LIMIT = 40_000;

export interface Quota {
  /** Pacific-time day the counters belong to, "YYYY-MM-DD". */
  day: string;
  reads: number;
  writes: number;
}

/** The quota day for a moment in time. */
export function quotaDay(nowMs: number): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(
    new Date(nowMs),
  );
}

export function parseQuota(state: Record<string, string | undefined>, nowMs: number): Quota {
  const day = quotaDay(nowMs);
  if (state.quota_day !== day) return { day, reads: 0, writes: 0 };
  return { day, reads: Number(state.quota_reads) || 0, writes: Number(state.quota_writes) || 0 };
}

export function quotaToState(q: Quota): Record<string, string> {
  return { quota_day: q.day, quota_reads: String(q.reads), quota_writes: String(q.writes) };
}

export const writesLeft = (q: Quota) => Math.max(0, WRITE_LIMIT - q.writes);
export const readsLeft = (q: Quota) => Math.max(0, READ_LIMIT - q.reads);
