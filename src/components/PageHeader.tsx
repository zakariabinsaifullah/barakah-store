import { ArrowLeft } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

interface Props {
  title: ReactNode;
  subtitle?: ReactNode;
  /** Shows a back arrow to this route. */
  backTo?: string;
  actions?: ReactNode;
}

export function PageHeader({ title, subtitle, backTo, actions }: Props) {
  const { t } = useTranslation();
  return (
    <div className="mb-4 flex flex-wrap items-center gap-3">
      {backTo && (
        <Link
          to={backTo}
          aria-label={t('common.back')}
          title={t('common.back')}
          className="flex size-10 items-center justify-center rounded-lg border border-line bg-surface text-muted hover:bg-raised hover:text-ink"
        >
          <ArrowLeft className="size-5" aria-hidden />
        </Link>
      )}
      <div className="min-w-0 flex-1">
        <h1 className="text-2xl font-semibold">{title}</h1>
        {subtitle && <p className="text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-3">{actions}</div>}
    </div>
  );
}
