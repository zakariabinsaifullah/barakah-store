/**
 * The real cloud: the owner's own free Firebase project (Firestore + email/password sign-in).
 * Every synced row is one document: shops/{uid}/records/{table}__{rowId}.
 * Firestore's own offline cache is switched off: SQLite is the offline store.
 */
import { deleteApp, type FirebaseApp, initializeApp } from 'firebase/app';
import {
  type Auth,
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  type CollectionReference,
  doc,
  type Firestore,
  getDocFromServer,
  getDocsFromServer,
  initializeFirestore,
  limit,
  memoryLocalCache,
  orderBy,
  type Query,
  query,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
  serverTimestamp,
  setDoc,
  startAfter,
  Timestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import type { FirebaseConfig } from './config';
import { docKey, type OutgoingDoc, type PushResult, type Remote, type RemoteDoc } from './remote';

/** `code` maps to the i18n key `sync.error.<code>`. */
export class SyncError extends Error {
  constructor(
    readonly code:
      'wrongLogin' | 'offline' | 'rules' | 'notSignedIn' | 'badConfig' | 'otherShop' | 'failed',
  ) {
    super(code);
    this.name = 'SyncError';
  }
}

export function toSyncError(e: unknown): SyncError {
  if (e instanceof SyncError) return e;
  const code = e && typeof e === 'object' && 'code' in e ? String(e.code) : '';
  if (/invalid-credential|wrong-password|user-not-found|invalid-email|user-disabled/.test(code)) {
    return new SyncError('wrongLogin');
  }
  if (/network-request-failed|unavailable|deadline-exceeded/.test(code))
    return new SyncError('offline');
  if (/permission-denied|unauthenticated/.test(code)) return new SyncError('rules');
  if (/invalid-api-key|api-key-not-valid|configuration-not-found|app-not-authorized/.test(code)) {
    return new SyncError('badConfig');
  }
  return new SyncError('failed');
}

const isDenied = (e: unknown) =>
  !!e && typeof e === 'object' && 'code' in e && e.code === 'permission-denied';

/** Firestore never fails a write while offline, it just waits. Nobody should wait for ever. */
const WRITE_TIMEOUT_MS = 25_000;
function orOffline<T>(work: Promise<T>): Promise<T> {
  let timer = 0;
  const timeout = new Promise<never>((_, reject) => {
    timer = window.setTimeout(() => reject(new SyncError('offline')), WRITE_TIMEOUT_MS);
  });
  return Promise.race([work, timeout]).finally(() => window.clearTimeout(timer));
}

export class FirebaseLink {
  private app: FirebaseApp | null = null;
  private auth: Auth | null = null;
  private store: Firestore | null = null;
  private listeners = new Set<(user: User | null) => void>();
  user: User | null = null;

  async connect(config: FirebaseConfig): Promise<void> {
    await this.disconnect();
    try {
      // The name must be the same on every start: Firebase keeps the saved sign-in under it,
      // so a changing name would sign the shop out each time the app is opened.
      this.app = initializeApp(config, `barakah-${config.projectId}`);
      this.auth = getAuth(this.app);
      this.store = initializeFirestore(this.app, { localCache: memoryLocalCache() });
    } catch (e) {
      throw toSyncError(e);
    }
    // Resolves once Firebase has restored (or not found) the saved sign-in.
    await new Promise<void>((resolve) => {
      let first = true;
      onAuthStateChanged(this.auth as Auth, (user) => {
        this.user = user;
        for (const fn of this.listeners) fn(user);
        if (first) {
          first = false;
          resolve();
        }
      });
    });
  }

  async disconnect(): Promise<void> {
    if (this.app) await deleteApp(this.app).catch(() => undefined);
    this.app = this.auth = this.store = null;
    this.user = null;
  }

  onUser(fn: (user: User | null) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** The password is never stored by the app; Firebase keeps its own session token. */
  async signIn(email: string, password: string): Promise<void> {
    if (!this.auth) throw new SyncError('badConfig');
    try {
      await signInWithEmailAndPassword(this.auth, email.trim(), password);
    } catch (e) {
      throw toSyncError(e);
    }
  }

  async signOut(): Promise<void> {
    if (this.auth) await signOut(this.auth);
  }

  private records(): CollectionReference {
    if (!this.store || !this.user) throw new SyncError('notSignedIn');
    return collection(this.store, 'shops', this.user.uid, 'records');
  }

  /** Reads one document: proves the config, the sign-in and the security rules all work. */
  async testConnection(): Promise<void> {
    try {
      await getDocsFromServer(query(this.records(), limit(1)));
    } catch (e) {
      throw toSyncError(e);
    }
  }

  remote(): Remote {
    return {
      push: async (docs: OutgoingDoc[]): Promise<PushResult> => {
        const records = this.records();
        const store = this.store as Firestore;
        const body = (d: OutgoingDoc) => ({ ...d, sts: serverTimestamp() });
        const rejected: string[] = [];
        try {
          const batch = writeBatch(store);
          for (const d of docs) batch.set(doc(records, docKey(d.t, d.id)), body(d));
          await orOffline(batch.commit());
        } catch (e) {
          if (!isDenied(e)) throw toSyncError(e);
          // The rules refuse a doc whose stamp is not newer than the cloud's. One refusal fails
          // the whole batch, so send them one at a time and note which ones were refused.
          for (const d of docs) {
            try {
              await orOffline(setDoc(doc(records, docKey(d.t, d.id)), body(d)));
            } catch (one) {
              if (!isDenied(one)) throw toSyncError(one);
              rejected.push(docKey(d.t, d.id));
            }
          }
          // Everything refused usually means the rules are not published, not a real conflict.
          // Unless the cloud already holds these very rows: then an earlier send did arrive
          // (the app was closed before it could note that) and there is nothing left to do.
          if (rejected.length === docs.length && docs.length > 1) {
            const first = docs[0] as OutgoingDoc;
            let alreadyThere = false;
            try {
              const snap = await getDocFromServer(doc(records, docKey(first.t, first.id)));
              alreadyThere = snap.exists() && String(snap.get('hlc')) >= first.hlc;
            } catch {
              // Cannot tell; treat it as a rules problem below.
            }
            if (!alreadyThere) throw new SyncError('rules');
          }
        }
        let serverTime: number | null = null;
        const written = docs.find((d) => !rejected.includes(docKey(d.t, d.id)));
        if (written) {
          try {
            const snap = await getDocFromServer(doc(records, docKey(written.t, written.id)));
            const sts: unknown = snap.get('sts');
            if (sts instanceof Timestamp) serverTime = sts.toMillis();
          } catch {
            // Only used for the clock check; not being able to read it back is not an error.
          }
        }
        return { rejected, serverTime };
      },

      pull: async (afterMs, pageSize, onPage) => {
        const records = this.records();
        let total = 0;
        let last: QueryDocumentSnapshot | undefined;
        try {
          for (;;) {
            const base = [where('sts', '>', Timestamp.fromMillis(afterMs)), orderBy('sts')];
            const page: Query = last
              ? query(records, ...base, startAfter(last), limit(pageSize))
              : query(records, ...base, limit(pageSize));
            const snap: QuerySnapshot = await getDocsFromServer(page);
            const docs: RemoteDoc[] = [];
            for (const d of snap.docs) {
              const v = d.data();
              if (!(v.sts instanceof Timestamp)) continue;
              docs.push({
                t: String(v.t),
                id: String(v.id),
                d: String(v.d),
                hlc: String(v.hlc),
                dev: String(v.dev),
                del: v.del ? 1 : 0,
                sts: v.sts.toMillis(),
              });
            }
            total += snap.size;
            if (docs.length > 0 && (await onPage(docs)) === false) break;
            if (snap.size < pageSize) break;
            last = snap.docs[snap.docs.length - 1];
          }
        } catch (e) {
          throw toSyncError(e);
        }
        return total;
      },

      serverTime: async () => {
        if (!this.store || !this.user) throw new SyncError('notSignedIn');
        try {
          const shop = doc(this.store, 'shops', this.user.uid);
          await orOffline(setDoc(shop, { clock: serverTimestamp() }, { merge: true }));
          const at: unknown = (await getDocFromServer(shop)).get('clock');
          return at instanceof Timestamp ? at.toMillis() : null;
        } catch (e) {
          throw toSyncError(e);
        }
      },
    };
  }
}
