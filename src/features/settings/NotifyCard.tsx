import { useQuery, useQueryClient } from '@tanstack/react-query';
import { disable, enable, isEnabled } from '@tauri-apps/plugin-autostart';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useApp } from '@/app/appContext';
import { CheckField, TextField } from '@/components/ui/field';
import { getAllSettings, setSettings } from '@/db/repos/settingsRepo';
import { parseNotifySettings } from '@/notify/daily';

/** Settings → নোটিফিকেশন: the daily summary and starting with the computer. */
export function NotifyCard() {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const queryClient = useQueryClient();
  const { data: notify } = useQuery({
    queryKey: ['notify-settings'],
    queryFn: async () => parseNotifySettings(await getAllSettings(ctx.db)),
  });
  const { data: autostart = false } = useQuery({ queryKey: ['autostart'], queryFn: isEnabled });

  const save = (values: Record<string, string>) => {
    setSettings(ctx.db, values)
      .then(() => queryClient.invalidateQueries({ queryKey: ['notify-settings'] }))
      .then(() => toast.success(t('common.saved')))
      .catch(() => toast.error(t('common.saveFailed')));
  };
  const setAutostart = (on: boolean) => {
    (on ? enable() : disable())
      .then(() => queryClient.invalidateQueries({ queryKey: ['autostart'] }))
      .then(() => toast.success(t('common.saved')))
      .catch(() => toast.error(t('common.saveFailed')));
  };

  return (
    <section className="rounded-xl border border-line bg-surface p-6 shadow-card">
      <h2 className="text-lg font-semibold">{t('term.notification')}</h2>
      <p className="text-sm text-muted">{t('notify.help')}</p>
      <div className="mt-4 grid grid-cols-3 items-end gap-4">
        <CheckField
          label={t('notify.daily')}
          checked={notify?.enabled ?? true}
          onChange={(e) => save({ notify_enabled: e.target.checked ? '1' : '0' })}
        />
        <TextField
          label={t('notify.time')}
          type="time"
          disabled={!(notify?.enabled ?? true)}
          value={notify?.time ?? '09:00'}
          onChange={(e) => e.target.value && save({ alert_notify_time: e.target.value })}
        />
        <CheckField
          label={t('notify.autostart')}
          checked={autostart}
          onChange={(e) => setAutostart(e.target.checked)}
        />
      </div>
    </section>
  );
}
