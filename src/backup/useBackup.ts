import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useApp } from '@/app/appContext';
import { getAllSettings } from '@/db/repos/settingsRepo';
import { BackupError, backupNow, type BackupState, parseBackupState } from './backup';

const EMPTY: BackupState = parseBackupState({});

export function useBackupState(): BackupState {
  const { ctx } = useApp();
  const { data } = useQuery({
    queryKey: ['backup-state'],
    queryFn: async () => parseBackupState(await getAllSettings(ctx.db)),
  });
  return data ?? EMPTY;
}

/** "এখনই ব্যাকআপ নিন" with a Bangla toast for the result. */
export function useBackupNow() {
  const { t } = useTranslation();
  const app = useApp();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);

  const run = useCallback(
    async (dir?: string): Promise<boolean> => {
      setBusy(true);
      try {
        await backupNow(app, { dir });
        toast.success(t('backup.done'));
        return true;
      } catch (e) {
        toast.error(t(`backup.error.${e instanceof BackupError ? e.code : 'failed'}`));
        return false;
      } finally {
        setBusy(false);
        await queryClient.invalidateQueries({ queryKey: ['backup-state'] });
      }
    },
    [app, queryClient, t],
  );
  return { run, busy };
}
