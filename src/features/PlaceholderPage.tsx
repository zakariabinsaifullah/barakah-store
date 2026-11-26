import { Hammer } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { EmptyState } from '@/components/EmptyState';

/** Stands in for a screen that a later phase builds. */
export function PlaceholderPage({ titleKey }: { titleKey: string }) {
  const { t } = useTranslation();
  return (
    <section className="w-full">
      <h1 className="text-2xl font-semibold">{t(titleKey)}</h1>
      <div className="mt-5 rounded-xl border border-line bg-surface shadow-card">
        <EmptyState
          icon={Hammer}
          title={t('common.comingSoonTitle')}
          help={t('common.comingSoonHelp')}
        />
      </div>
    </section>
  );
}
