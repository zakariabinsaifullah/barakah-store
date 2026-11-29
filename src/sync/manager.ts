/**
 * Runs sync in the background: every minute while online, shortly after each sale, and when
 * asked ("এখনই সিঙ্ক"). Holds the state the top bar and Settings show.
 */
import type { AppInfo } from '@/app/appContext';
import { countOutbox } from '@/db/repos/outboxRepo';
import { repairInvoiceCounter } from '@/db/repos/salesRepo';
import { getAllSettings, setSettings } from '@/db/repos/settingsRepo';
import { addSyncLog, getSyncState, setSyncState } from '@/db/repos/syncRepo';
import { toDhakaIso } from '@/domain/dates';
import { type FirebaseConfig, parseFirebaseConfig } from './config';
import { MAX_SKEW_MS, pull, push, QuotaReached, type SyncDeps } from './engine';
import { FirebaseLink, SyncError, toSyncError } from './firebase';
import { parseQuota, type Quota, quotaToState } from './quota';

export type SyncStatus = 'off' | 'signedOut' | 'idle' | 'syncing' | 'offline' | 'quota' | 'error';

export interface SyncSnapshot {
  status: SyncStatus;
  /** A config has been saved on this computer. */
  configured: boolean;
  enabled: boolean;
  email: string | null;
  /** Changes waiting to be uploaded. */
  pending: number;
  lastSyncAt: string | null;
  /** i18n key of the last problem (sync.error.*), or null. */
  error: string | null;
  clockWrong: boolean;
  quota: Quota | null;
}

const TICK_MS = 60_000;
const AFTER_SALE_MS = 5_000;
const BACKOFF_MS = [60_000, 5 * 60_000, 15 * 60_000];

export class SyncManager {
  readonly link = new FirebaseLink();
  private snapshot: SyncSnapshot = {
    status: 'off',
    configured: false,
    enabled: false,
    email: null,
    pending: 0,
    lastSyncAt: null,
    error: null,
    clockWrong: false,
    quota: null,
  };
  private listeners = new Set<() => void>();
  private timer = 0;
  private soon = 0;
  private running: Promise<void> | null = null;
  private failures = 0;
  private notBefore = 0;

  constructor(
    private readonly app: AppInfo,
    /** Called after rows from another device were stored, so screens can refresh. */
    private readonly onChanged: () => void,
  ) {}

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getSnapshot = () => this.snapshot;
  private set(patch: Partial<SyncSnapshot>) {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const fn of this.listeners) fn();
  }

  private deps(): SyncDeps {
    return {
      db: this.app.ctx.db,
      clock: this.app.ctx.clock,
      remote: this.link.remote(),
      now: Date.now,
    };
  }

  /** Reads the saved settings, connects, and starts the background timer. */
  async start(): Promise<void> {
    const raw = await getAllSettings(this.app.ctx.db);
    const config = raw.firebase_config ? parseFirebaseConfig(raw.firebase_config) : null;
    this.set({
      configured: !!config,
      enabled: raw.sync_enabled === '1',
      lastSyncAt: raw.last_sync_at || null,
    });
    this.link.onUser((user) => {
      this.set({ email: user?.email ?? null });
      void this.refresh();
    });
    if (config) {
      try {
        await this.link.connect(config);
      } catch (e) {
        this.set({ error: `sync.error.${toSyncError(e).code}` });
      }
    }
    await this.refresh();
    window.clearInterval(this.timer);
    this.timer = window.setInterval(() => void this.syncNow(false), TICK_MS);
    void this.syncNow(false);
  }

  stop(): void {
    window.clearInterval(this.timer);
    window.clearTimeout(this.soon);
  }

  /** Recomputes the resting status and the counters shown on screen. */
  async refresh(): Promise<void> {
    const { db } = this.app.ctx;
    const state = await getSyncState(db);
    const s = this.snapshot;
    const status: SyncStatus =
      !s.configured || !s.enabled
        ? 'off'
        : !this.link.user
          ? 'signedOut'
          : s.status === 'syncing' ||
              s.status === 'offline' ||
              s.status === 'quota' ||
              s.status === 'error'
            ? s.status
            : 'idle';
    this.set({
      status,
      pending: await countOutbox(db),
      clockWrong: Math.abs(Number(state.clock_skew_ms) || 0) > MAX_SKEW_MS,
      quota: parseQuota(state, Date.now()),
    });
  }

  /** A sale was just saved: sync in a few seconds (several sales in a row make one sync). */
  requestSoon(): void {
    window.clearTimeout(this.soon);
    this.soon = window.setTimeout(() => void this.syncNow(false), AFTER_SALE_MS);
    void this.refresh();
  }

  /** `manual` = the owner pressed the button: ignores the wait after an earlier failure. */
  syncNow(manual = true): Promise<void> {
    if (this.running) return this.running;
    const s = this.snapshot;
    if (!s.configured || !s.enabled || !this.link.user) return this.refresh();
    if (!manual && Date.now() < this.notBefore) return Promise.resolve();
    this.running = this.run().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async run(): Promise<void> {
    const { db } = this.app.ctx;
    this.set({ status: 'syncing', error: null });
    try {
      // Send first, in batches, then fetch what the other computers wrote.
      for (let i = 0; i < 20; i += 1) {
        const out = await push(this.deps());
        if (out.pushed + out.rejected > 0) {
          await addSyncLog(db, 'push', String(out.pushed + out.rejected));
        }
        if (out.pushed + out.rejected === 0 || out.remaining === 0) break;
      }
      const got = await pull(this.deps());
      if (got.fetched > 0) await addSyncLog(db, 'pull', String(got.fetched));
      if (got.applied > 0) {
        await repairInvoiceCounter(db, this.app.deviceCode);
        this.onChanged();
      }
      const at = toDhakaIso(new Date());
      await setSettings(db, { last_sync_at: at });
      this.failures = 0;
      this.notBefore = 0;
      this.set({ status: 'idle', lastSyncAt: at });
    } catch (e) {
      if (e instanceof QuotaReached) {
        // What was fetched before the limit is already stored: show it.
        await repairInvoiceCounter(db, this.app.deviceCode);
        this.onChanged();
        this.set({ status: 'quota', error: 'sync.error.quota' });
        await addSyncLog(db, 'error', 'quota');
      } else {
        const err = toSyncError(e);
        // Wait longer after each failure in a row: 1, 5, then 15 minutes.
        this.notBefore =
          Date.now() + (BACKOFF_MS[Math.min(this.failures, BACKOFF_MS.length - 1)] as number);
        this.failures += 1;
        this.set({
          status: err.code === 'offline' ? 'offline' : 'error',
          error: `sync.error.${err.code}`,
        });
        await addSyncLog(db, 'error', err.code);
      }
    }
    await this.refresh();
  }

  // ───────── settings actions ─────────

  /** Saves the pasted config and connects. Throws SyncError('badConfig') when it is not usable. */
  async saveConfig(text: string): Promise<FirebaseConfig> {
    const config = parseFirebaseConfig(text);
    if (!config) throw new SyncError('badConfig');
    await this.link.connect(config);
    await setSettings(this.app.ctx.db, { firebase_config: JSON.stringify(config) });
    this.set({ configured: true, error: null });
    await this.refresh();
    return config;
  }

  async signIn(email: string, password: string): Promise<void> {
    await this.link.signIn(email, password);
    await this.link.testConnection();
    try {
      await this.checkCloudIsOurs();
    } catch (e) {
      await this.link.signOut();
      throw e;
    }
    await this.refresh();
  }

  /**
   * A computer that has never synced must not be switched on against a cloud that already
   * holds another computer's records: both would be computer "A", invoice numbers would
   * repeat and the two shops would be mixed. Such a computer has to use "Join an existing
   * shop" instead.
   */
  private async checkCloudIsOurs(): Promise<void> {
    const { db } = this.app.ctx;
    const state = await getSyncState(db);
    if (state.pull_cursor) return;
    let foreign = false;
    const read = await this.link.remote().pull(0, 50, async (docs) => {
      foreign = docs.some((d) => d.dev !== this.app.ctx.deviceId);
      return false;
    });
    const quota = parseQuota(state, Date.now());
    quota.reads += Math.max(1, read);
    await setSyncState(db, quotaToState(quota));
    if (foreign) throw new SyncError('otherShop');
  }

  async signOut(): Promise<void> {
    await this.link.signOut();
    await this.refresh();
  }

  async setEnabled(enabled: boolean): Promise<void> {
    await setSettings(this.app.ctx.db, { sync_enabled: enabled ? '1' : '0' });
    this.set({ enabled, status: enabled ? 'idle' : 'off', error: null });
    await this.refresh();
    if (enabled) void this.syncNow();
  }
}

let current: SyncManager | null = null;

/** The one sync manager of this window. */
export function getSyncManager(app: AppInfo, onChanged: () => void): SyncManager {
  current ??= new SyncManager(app, onChanged);
  return current;
}

/** The manager, once the app has started it (null before that). */
export function currentSyncManager(): SyncManager | null {
  return current;
}
