import { ArrowDownToLine } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSettings } from '@/app/settingsContext';
import { withDigits } from '@/domain/digits';
import { UpdateDialog } from './UpdateDialog';
import { useUpdate } from './updater';

/** Top bar: shows only when a newer version is waiting. Never updates without being asked. */
export function UpdateChip() {
  const { t } = useTranslation();
  const { settings } = useSettings();
  const { data: update } = useUpdate();
  const [open, setOpen] = useState(false);
  if (!update) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex h-9 shrink-0 items-center gap-2 rounded-lg border border-success/50 bg-success/10 px-3 text-sm font-medium text-success transition-colors hover:bg-success/20"
      >
        <ArrowDownToLine className="size-4.5" aria-hidden />
        {t('update.chip', { version: withDigits(update.version, settings.digits) })}
      </button>
      <UpdateDialog update={update} open={open} onOpenChange={setOpen} />
    </>
  );
}
