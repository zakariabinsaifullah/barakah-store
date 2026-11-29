/** What the sync engine needs from the cloud. Firestore implements it; tests use a fake. */

export interface RemoteDoc {
  /** Table name. */
  t: string;
  id: string;
  /** The whole row as JSON. */
  d: string;
  hlc: string;
  /** Device that wrote it. */
  dev: string;
  del: 0 | 1;
  /** Server time of the write, in milliseconds. */
  sts: number;
}

export type OutgoingDoc = Omit<RemoteDoc, 'sts'>;

export interface PushResult {
  /** Keys ("table__id") the cloud refused because it already has a newer version. */
  rejected: string[];
  /** The server's clock just after the write, when it could be read. */
  serverTime: number | null;
}

export interface Remote {
  /** Writes the docs. Throws when the network or sign-in fails. */
  push(docs: OutgoingDoc[]): Promise<PushResult>;
  /**
   * Reads every doc written after `afterMs`, oldest first, a page at a time.
   * `onPage` may return false to stop early. Returns how many docs were read.
   */
  pull(
    afterMs: number,
    pageSize: number,
    onPage: (docs: RemoteDoc[]) => Promise<boolean | void>,
  ): Promise<number>;
  /**
   * The server's clock right now (costs one write and one read), or null when it cannot be
   * read. Lets a computer whose clock was wrong find out that it has been fixed.
   */
  serverTime?(): Promise<number | null>;
}

export const docKey = (table: string, id: string) => `${table}__${id}`;
