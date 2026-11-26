import { useQueryClient } from '@tanstack/react-query';
import { open, save } from '@tauri-apps/plugin-dialog';
import { DatabaseBackup, FolderOpen, HardDriveDownload, History, Usb } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useApp } from '@/app/appContext';
import { useSettings } from '@/app/settingsContext';
import { BackupError, checkBackupDir, exportCsvZip } from '@/backup/backup';
import { useBackupNow, useBackupState } from '@/backup/useBackup';
import { Button } from '@/components/ui/button';
import { SelectField } from '@/components/ui/field';
import { APP_FILE_PREFIX } from '@/config/app';
import { setSettings } from '@/db/repos/settingsRepo';
import { dhakaDateOf, formatDate, todayDhaka } from '@/domain/dates';
import { withDigits } from '@/domain/digits';
import { cn } from '@/lib/cn';
import { RestoreDialog } from './RestoreDialog';

const KEEP_CHOICES = [10, 30, 60, 90];

export function BackupCard() {
  const { t } = useTranslation();
  const app = useApp();
  const { settings } = useSettings();
  const queryClient = useQueryClient();
  const state = useBackupState();
  const { run, busy } = useBackupNow();
  const [restoring, setRestoring] = useState(false);
  const num = (s: string | number) => withDigits(String(s), settings.digits);

  const saveSetting = async (values: Record<string, string>) => {
    await setSettings(app.ctx.db, values);
    await queryClient.invalidateQueries({ queryKey: ['backup-state'] });
  };

  const chooseFolder = async () => {
    const dir = await open({ directory: true, defaultPath: state.dir ?? undefined });
    if (typeof dir !== 'string') return;
    try {
      checkBackupDir(dir, app.dataDir);
    } catch (e) {
      toast.error(t(`backup.error.${e instanceof BackupError ? e.code : 'failed'}`));
      return;
    }
    await saveSetting({ backup_dir: dir });
    toast.success(t('common.saved'));
  };

  const penDrive = async () => {
    const dir = await open({ directory: true, title: t('backup.penDrive') });
    if (typeof dir === 'string') await run(dir);
  };

  const exportZip = async () => {
    const dest = await save({
      defaultPath: `${APP_FILE_PREFIX}_export_${todayDhaka()}.zip`,
      filters: [{ name: 'ZIP', extensions: ['zip'] }],
    });
    if (!dest) return;
    try {
      await exportCsvZip(dest);
      toast.success(t('backup.exportDone'));
    } catch {
      toast.error(t('backup.error.failed'));
    }
  };

  return (
    <section className="rounded-xl border border-line bg-surface p-6 shadow-card">
      <h2 className="text-lg font-semibold">{t('term.backup')}</h2>
      <p className="text-sm text-muted">{t('backup.help')}</p>

      <div className="mt-4 grid grid-cols-3 gap-4">
        <div className="col-span-2">
          <p className="mb-1 text-sm font-medium text-muted">{t('backup.folder')}</p>
          <div className="flex items-center gap-3">
            <p
              className={cn(
                'min-h-10 min-w-0 flex-1 rounded-lg border border-line-strong bg-raised px-3 py-2 break-all',
                !state.dir && 'text-warning',
              )}
            >
              {state.dir ?? t('backup.noFolder')}
            </p>
            <Button variant="outline" onClick={() => void chooseFolder()}>
              <FolderOpen className="size-5" aria-hidden />
              {t('backup.chooseFolder')}
            </Button>
          </div>
        </div>
        <SelectField
          label={t('backup.keep')}
          value={state.keep}
          onChange={(e) => void saveSetting({ backup_keep: e.target.value })}
        >
          {[...new Set([...KEEP_CHOICES, state.keep])]
            .sort((a, b) => a - b)
            .map((n) => (
              <option key={n} value={n}>
                {t('backup.keepCount', { count: num(n) })}
              </option>
            ))}
        </SelectField>
      </div>

      <p className={cn('mt-4', state.stale ? 'text-warning' : 'text-muted')}>
        {t('backup.last')}:{' '}
        <span className="font-medium">
          {state.lastAt
            ? `${formatDate(dhakaDateOf(state.lastAt), settings.language, settings.digits)} · ${num(state.lastAt.slice(11, 16))}`
            : t('backup.never')}
        </span>
      </p>

      <div className="mt-4 flex flex-wrap gap-3">
        <Button disabled={busy || !state.dir} onClick={() => void run()}>
          <DatabaseBackup className="size-5" aria-hidden />
          {t('backup.now')}
        </Button>
        <Button variant="outline" disabled={busy} onClick={() => void penDrive()}>
          <Usb className="size-5" aria-hidden />
          {t('backup.penDrive')}
        </Button>
        <Button variant="outline" onClick={() => void exportZip()}>
          <HardDriveDownload className="size-5" aria-hidden />
          {t('backup.export')}
        </Button>
        <Button
          variant="outline"
          className="ml-auto text-danger"
          onClick={() => setRestoring(true)}
        >
          <History className="size-5" aria-hidden />
          {t('restore.title')}
        </Button>
      </div>
      <RestoreDialog open={restoring} onOpenChange={setRestoring} startDir={state.dir} />
    </section>
  );
}
