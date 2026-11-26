import type { Update } from '@tauri-apps/plugin-updater';
import { relaunch } from '@tauri-apps/plugin-process';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useApp } from '@/app/appContext';
import { useSettings } from '@/app/settingsContext';
import { backupNow } from '@/backup/backup';
import { Button } from '@/components/ui/button';
import { FormActions, FormDialog } from '@/components/ui/dialog';
import { withDigits } from '@/domain/digits';

type Step = 'ask' | 'backup' | 'backupFailed' | 'download' | 'failed';

function Body({ update, onClose }: { update: Update; onClose: () => void }) {
  const { t } = useTranslation();
  const app = useApp();
  const { settings } = useSettings();
  const [step, setStep] = useState<Step>('ask');
  const [percent, setPercent] = useState<number | null>(null);
  const busy = step === 'backup' || step === 'download';

  const install = async () => {
    setStep('download');
    setPercent(null);
    try {
      let total = 0;
      let done = 0;
      await update.downloadAndInstall((event) => {
        if (event.event === 'Started') total = event.data.contentLength ?? 0;
        if (event.event === 'Progress') {
          done += event.data.chunkLength;
          if (total > 0) setPercent(Math.min(100, Math.round((done / total) * 100)));
        }
      });
      // On Windows the installer restarts the app itself; elsewhere we do it here.
      await relaunch();
    } catch {
      setStep('failed');
    }
  };

  // The data is never touched by an update, but a backup first costs nothing.
  const start = async () => {
    setStep('backup');
    try {
      await backupNow(app);
    } catch {
      setStep('backupFailed');
      return;
    }
    await install();
  };

  return (
    <div>
      <p>{t('update.body', { version: withDigits(update.version, settings.digits) })}</p>
      <p className="mt-2 text-muted">{t('update.keepsData')}</p>
      {update.body?.trim() && (
        <pre className="mt-3 max-h-40 overflow-y-auto rounded-lg bg-raised px-4 py-3 font-[inherit] text-sm whitespace-pre-wrap text-muted">
          {update.body.trim()}
        </pre>
      )}

      {step === 'backup' && <p className="mt-4 font-medium">{t('update.backingUp')}</p>}
      {step === 'download' && (
        <div className="mt-4">
          <p className="font-medium">
            {t('update.downloading')}
            {percent !== null && ` ${withDigits(String(percent), settings.digits)}%`}
          </p>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-raised">
            <div
              className="h-full rounded-full bg-primary transition-[width] duration-300"
              style={{ width: `${percent ?? 5}%` }}
            />
          </div>
          <p className="mt-2 text-sm text-muted">{t('update.dontClose')}</p>
        </div>
      )}
      {step === 'backupFailed' && (
        <p className="mt-4 rounded-lg bg-warning/10 px-4 py-3 text-warning">
          {t('update.backupFailed')}
        </p>
      )}
      {step === 'failed' && (
        <p className="mt-4 rounded-lg bg-danger/10 px-4 py-3 text-danger">{t('update.failed')}</p>
      )}

      <FormActions>
        <Button variant="outline" onClick={onClose} disabled={busy}>
          {t('update.later')}
        </Button>
        {step === 'backupFailed' ? (
          <Button onClick={() => void install()}>{t('update.withoutBackup')}</Button>
        ) : (
          <Button onClick={() => void start()} disabled={busy}>
            {t(step === 'failed' ? 'update.retry' : 'update.install')}
          </Button>
        )}
      </FormActions>
    </div>
  );
}

/** Asks before updating, takes a backup, then downloads, installs and restarts. */
export function UpdateDialog({
  update,
  open,
  onOpenChange,
}: {
  update: Update;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  return (
    <FormDialog open={open} onOpenChange={onOpenChange} title={t('update.title')}>
      {open && <Body update={update} onClose={() => onOpenChange(false)} />}
    </FormDialog>
  );
}
