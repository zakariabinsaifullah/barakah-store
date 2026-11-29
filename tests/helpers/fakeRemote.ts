import type { OutgoingDoc, PushResult, Remote, RemoteDoc } from '@/sync/remote';
import { docKey } from '@/sync/remote';

/**
 * An in-memory stand-in for Firestore that follows the same rule as the security rules:
 * an update is accepted only when its hlc is newer than the stored one.
 */
export class FakeCloud {
  docs = new Map<string, RemoteDoc>();
  /** Server clock; every write gets a later time. */
  time = 1_800_000_000_000;
  online = true;
  reads = 0;
  writes = 0;
  /** Set to let devices ask the server for the time. */
  tellsTime = false;

  remote(): Remote {
    return {
      push: async (docs: OutgoingDoc[]): Promise<PushResult> => {
        if (!this.online) throw new Error('offline');
        const rejected: string[] = [];
        this.time += 1;
        for (const doc of docs) {
          const key = docKey(doc.t, doc.id);
          const old = this.docs.get(key);
          this.writes += 1;
          if (old && !(doc.hlc > old.hlc)) rejected.push(key);
          else this.docs.set(key, { ...doc, sts: this.time });
        }
        return { rejected, serverTime: this.time };
      },
      pull: async (afterMs, pageSize, onPage) => {
        if (!this.online) throw new Error('offline');
        const all = [...this.docs.values()]
          .filter((d) => d.sts > afterMs)
          .sort((a, b) => a.sts - b.sts);
        let read = 0;
        for (let i = 0; i < all.length; i += pageSize) {
          const page = all.slice(i, i + pageSize);
          read += page.length;
          if ((await onPage(page)) === false) break;
        }
        this.reads += Math.max(1, read);
        return read;
      },
      ...(this.tellsTime
        ? {
            serverTime: async () => {
              if (!this.online) throw new Error('offline');
              return this.time;
            },
          }
        : {}),
    };
  }
}
