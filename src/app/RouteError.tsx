import { useTranslation } from 'react-i18next';
import { useRouteError } from 'react-router-dom';
import { Button } from '@/components/ui/button';

/**
 * Shown instead of a screen that broke while drawing. Nothing saved is lost: the records are
 * in the database, and reloading the app brings the screens back.
 */
export function RouteError() {
  const { t } = useTranslation();
  const error = useRouteError();
  console.error(error);
  return (
    <div className="mx-auto max-w-xl p-8">
      <h1 className="text-xl font-bold text-danger">{t('app.screenError')}</h1>
      <p className="mt-2 text-muted">{t('app.screenErrorHelp')}</p>
      <Button className="mt-5" onClick={() => window.location.reload()}>
        {t('app.reload')}
      </Button>
      <pre className="mt-6 rounded-lg border border-line bg-surface p-3 text-sm whitespace-pre-wrap text-muted">
        {error instanceof Error ? error.message : String(error)}
      </pre>
    </div>
  );
}
