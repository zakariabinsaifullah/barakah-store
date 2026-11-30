import { refreshShopData } from './refresh';
import { useQueryClient } from '@tanstack/react-query';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { useCallback, useEffect, useState } from 'react';
import { RouterProvider } from 'react-router-dom';
import { autoBackup } from '@/backup/backup';
import { LockScreen } from '@/features/lock/LockScreen';
import { type PinState, usePinState } from '@/features/lock/pinState';
import { SetupWizard } from '@/features/setup/SetupWizard';
import { CHECK_EVERY_MS, maybeNotify } from '@/notify/daily';
import { getSyncManager } from '@/sync/manager';
import { useApp } from './appContext';
import { router } from './router';

const ACTIVITY = ['mousedown', 'keydown', 'wheel', 'touchstart'] as const;

/**
 * Decides what the window shows: the first-run setup, the lock screen, or the app.
 * Also runs the automatic backups (first launch of the day and when the window closes).
 */
export function AppGate({
  onboarded,
  pin: initialPin,
}: {
  onboarded: boolean;
  pin: PinState | null;
}) {
  const app = useApp();
  const queryClient = useQueryClient();
  const [ready, setReady] = useState(onboarded);
  // Created before the first screen so the top bar can show its state straight away.
  const [sync] = useState(() => getSyncManager(app, () => void refreshShopData(queryClient)));
  const { data: pin } = usePinState(initialPin);
  const [locked, setLocked] = useState(!!initialPin);

  // Lock again after the chosen minutes without any click or key.
  useEffect(() => {
    if (!pin || locked) return;
    let timer = 0;
    const restart = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setLocked(true), pin.idleMinutes * 60_000);
    };
    restart();
    for (const name of ACTIVITY) window.addEventListener(name, restart, { passive: true });
    return () => {
      window.clearTimeout(timer);
      for (const name of ACTIVITY) window.removeEventListener(name, restart);
    };
  }, [pin, locked]);

  const refreshBackupState = useCallback(
    () => queryClient.invalidateQueries({ queryKey: ['backup-state'] }),
    [queryClient],
  );

  useEffect(() => {
    if (!ready) return;
    autoBackup(app, 'start')
      .then(refreshBackupState)
      .catch((e: unknown) => console.error(e));
    // Closing waits (at most a few seconds) for a last backup of today's work.
    const unlisten = getCurrentWindow().onCloseRequested(async () => {
      await Promise.race([
        // One last upload (at most 5 seconds), then the closing backup.
        Promise.race([sync.syncNow(false), new Promise((r) => window.setTimeout(r, 5000))])
          .catch((e: unknown) => console.error(e))
          .then(() => autoBackup(app, 'close'))
          .catch((e: unknown) => console.error(e)),
        new Promise((resolve) => window.setTimeout(resolve, 8000)),
      ]);
    });
    return () => {
      void unlisten.then((stop) => stop());
    };
  }, [app, ready, refreshBackupState, sync]);

  // Cloud sync runs in the background once setup is done.
  useEffect(() => {
    if (!ready) return;
    void sync.start().catch((e: unknown) => console.error(e));
    return () => sync.stop();
  }, [ready, sync]);

  // The daily summary notification: checked now and every 15 minutes.
  useEffect(() => {
    if (!ready) return;
    const check = () => void maybeNotify(app).catch((e: unknown) => console.error(e));
    check();
    const timer = window.setInterval(check, CHECK_EVERY_MS);
    return () => window.clearInterval(timer);
  }, [app, ready]);

  if (!ready) return <SetupWizard onDone={() => setReady(true)} />;
  return (
    <>
      <RouterProvider router={router} />
      {pin && locked && <LockScreen pin={pin} onUnlock={() => setLocked(false)} />}
    </>
  );
}
