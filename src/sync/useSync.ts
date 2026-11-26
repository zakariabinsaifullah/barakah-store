import { useSyncExternalStore } from 'react';
import { currentSyncManager, type SyncSnapshot } from './manager';

const OFF: SyncSnapshot = {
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
const noop = () => () => undefined;

/** Live sync state for the top bar and Settings. */
export function useSync(): SyncSnapshot {
  const manager = currentSyncManager();
  return useSyncExternalStore(manager?.subscribe ?? noop, manager?.getSnapshot ?? (() => OFF));
}
