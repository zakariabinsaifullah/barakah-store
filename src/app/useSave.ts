import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { errorKey } from '@/lib/form';
import { refreshShopData } from './refresh';

/**
 * Runs a write, refreshes every list, and shows a Bangla toast for success or failure.
 * Returns true when the write succeeded.
 */
export function useSave() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [saving, setSaving] = useState(false);

  const save = useCallback(
    async (action: () => Promise<unknown>, doneKey = 'common.saved'): Promise<boolean> => {
      setSaving(true);
      try {
        await action();
        await refreshShopData(queryClient);
        toast.success(t(doneKey));
        return true;
      } catch (e) {
        console.error(e);
        toast.error(t(errorKey(e)));
        return false;
      } finally {
        setSaving(false);
      }
    },
    [queryClient, t],
  );

  return { save, saving };
}
