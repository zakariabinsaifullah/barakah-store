import { getVersion } from '@tauri-apps/api/app';
import { useQuery } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSettings } from '@/app/settingsContext';
import { Button } from '@/components/ui/button';
import { withDigits } from '@/domain/digits';
import { UpdateDialog } from './UpdateDialog';
import { useUpdate } from './updater';

/** Settings: the installed version, a "check now" button, and the update when there is one. */
export function UpdateCard() {
  const { t } = useTranslation();
  const { settings } = useSettings();
  const version = useQuery({ queryKey: ['app-version'], queryFn: getVersion, staleTime: Infinity });
  const { data: update, isFetching, isFetched, refetch } = useUpdate();
  const [open, setOpen] = useState(false);
  const num = (v: string) => withDigits(v, settings.digits);

  return (
    <section className="rounded-xl border border-line bg-surface p-6 shadow-card">
      <h2 className="text-lg font-semibold">{t('update.card')}</h2>
      <p className="mt-1 text-muted">{t('update.help')}</p>
      <div className="mt-4 flex flex-wrap items-center gap-4">
        <p>
          <span className="text-muted">{t('update.current')}</span>{' '}
          <span className="font-semibold">{version.data ? num(version.data) : '—'}</span>
        </p>
        {update ? (
          <>
            <p className="font-medium text-success">
              {t('update.available', { version: num(update.version) })}
            </p>
            <Button onClick={() => setOpen(true)}>{t('update.install')}</Button>
          </>
        ) : (
          isFetched && !isFetching && <p className="text-muted">{t('update.none')}</p>
        )}
        <Button
          variant="outline"
          className="ml-auto"
          disabled={isFetching}
          onClick={() => void refetch()}
        >
          <RefreshCw className={isFetching ? 'size-4.5 animate-spin' : 'size-4.5'} aria-hidden />
          {t(isFetching ? 'update.checking' : 'update.check')}
        </Button>
      </div>
      {update && <UpdateDialog update={update} open={open} onOpenChange={setOpen} />}
    </section>
  );
}
