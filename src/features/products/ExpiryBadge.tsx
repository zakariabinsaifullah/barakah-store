import { useTranslation } from 'react-i18next';
import { useSettings } from '@/app/settingsContext';
import { Badge } from '@/components/ui/badge';
import { daysBetween, formatMonthYear, type Ymd } from '@/domain/dates';

/** Expiry as printed on the pack ("০৮/২০২৭"), red when expired, amber within 30 days. */
export function ExpiryBadge({ date, today }: { date: Ymd | null; today: Ymd }) {
  const { t } = useTranslation();
  const { settings } = useSettings();
  if (!date) return <span className="text-subtle">—</span>;
  const text = formatMonthYear(date, settings.digits);
  const days = daysBetween(today, date);
  if (days < 0) return <Badge tone="danger">{`${text} · ${t('term.expired')}`}</Badge>;
  if (days <= 30) return <Badge tone="warning">{text}</Badge>;
  return <span className="tabular-nums">{text}</span>;
}
