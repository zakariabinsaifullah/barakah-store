import { invoke } from '@tauri-apps/api/core';

export type SqlValue = string | number | null;

export interface Stmt {
  sql: string;
  params?: SqlValue[];
}

/** The only door to the database. Repositories are the only callers. */
export interface Db {
  query<T>(sql: string, params?: SqlValue[]): Promise<T[]>;
  /** Runs every statement in one transaction; any failure rolls all of them back. */
  batch(stmts: Stmt[]): Promise<void>;
}

export class DbError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'DbError';
  }
}

function toDbError(e: unknown): DbError {
  if (e && typeof e === 'object' && 'code' in e && 'message' in e) {
    const { code, message } = e as { code: unknown; message: unknown };
    return new DbError(String(code), String(message));
  }
  return new DbError('unknown', e instanceof Error ? e.message : String(e));
}

export const tauriDb: Db = {
  async query<T>(sql: string, params: SqlValue[] = []): Promise<T[]> {
    try {
      return await invoke<T[]>('db_query', { sql, params });
    } catch (e) {
      throw toDbError(e);
    }
  },
  async batch(stmts: Stmt[]): Promise<void> {
    if (stmts.length === 0) return;
    try {
      await invoke('db_batch', {
        stmts: stmts.map((s) => ({ sql: s.sql, params: s.params ?? [] })),
      });
    } catch (e) {
      throw toDbError(e);
    }
  },
};
