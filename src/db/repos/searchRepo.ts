/**
 * Search by sound, so Bangla typing finds English names and English typing finds Bangla
 * names. Keys live in the local `search_keys` table and are (re)built from each row's own
 * text whenever that text is new or has changed — also for rows that arrived by sync.
 */
import { SKELETON_SQL, skeletonPatterns, soundPattern, soundText } from '@/domain/phonetic';
import type { Db, SqlValue, Stmt } from '../client';

/** SQL condition: the row with this id sounds like the term. Takes one parameter (`soundLike`). */
export const soundsLike = (idExpr: string) =>
  `EXISTS (SELECT 1 FROM search_keys sk WHERE sk.row_id = ${idExpr} AND sk.phon LIKE ?)`;

/** The parameter for `soundsLike`. A term too short for a loose match matches nothing. */
export const soundLike = (term: string): string => soundPattern(term) ?? '\u0001';

/**
 * SQL condition (with its parameters): the row's consonants match every word of the term, in
 * any order. The loosest match, for English names heard or typed in Bangla and the reverse
 * ("হুইল পাউডার" → "Wheel Washing Powder"). Always false when the term is too short.
 */
export function consonantsLike(
  idExpr: string,
  term: string,
  /** Each word must be a whole word of the row, not just the start of one (for ranking). */
  whole = false,
): { sql: string; params: SqlValue[] } {
  const patterns = skeletonPatterns(term, whole);
  if (!patterns) return { sql: '0', params: [] };
  const skel = whole ? `${SKELETON_SQL('sk.phon')} || ' '` : SKELETON_SQL('sk.phon');
  return {
    sql: `EXISTS (SELECT 1 FROM search_keys sk WHERE sk.row_id = ${idExpr}
      AND ${patterns.map(() => `${skel} LIKE ?`).join(' AND ')})`,
    params: patterns,
  };
}

const SOURCES: [table: string, text: string][] = [
  ['products', 'search_text'],
  ['customers', 'search_text'],
  ['companies', 'search_text'],
  ['srs', 'name'],
];
const STALE_SQL = SOURCES.map(
  ([table, text]) =>
    `SELECT t.id, '${table}' AS tbl, t.${text} AS src FROM ${table} t
     LEFT JOIN search_keys sk ON sk.row_id = t.id
     WHERE sk.row_id IS NULL OR sk.src <> t.${text}`,
).join(' UNION ALL ');

/** Builds the keys that are missing or out of date. Cheap when there is nothing to do. */
export async function ensureSearchKeys(db: Db): Promise<void> {
  for (let round = 0; round < 20; round++) {
    const stale = await db.query<{ id: string; tbl: string; src: string }>(
      `SELECT * FROM (${STALE_SQL}) LIMIT 2000`,
    );
    if (stale.length === 0) return;
    const stmts: Stmt[] = stale.map((r) => ({
      sql: `INSERT INTO search_keys(row_id, tbl, src, phon) VALUES (?, ?, ?, ?)
            ON CONFLICT(row_id) DO UPDATE SET src = excluded.src, phon = excluded.phon`,
      params: [r.id, r.tbl, r.src, soundText(r.src)],
    }));
    await db.batch(stmts);
  }
}
