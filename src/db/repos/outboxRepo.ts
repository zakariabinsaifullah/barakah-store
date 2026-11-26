import type { Db } from '@/db/client';

/** Number of changes waiting to be uploaded. */
export async function countOutbox(db: Db): Promise<number> {
  const rows = await db.query<{ n: number }>('SELECT COUNT(*) AS n FROM sync_outbox');
  return rows[0]?.n ?? 0;
}
