/** Small display components. Money, quantities and dates are only ever shown through these. */
import { useTranslation } from 'react-i18next';
import { useSettings } from '@/app/settingsContext';
import { formatDate, type Ymd } from '@/domain/dates';
import { formatTaka } from '@/domain/money';
import { formatQty } from '@/domain/qty';
import { cn } from '@/lib/cn';

export function MoneyText({ paisa, className }: { paisa: number; className?: string }) {
  const { settings } = useSettings();
  return (
    <span className={cn('tabular-nums', className)}>{formatTaka(paisa, settings.digits)}</span>
  );
}

interface QtyProps {
  qty: number;
  unitsPerPack: number;
  /** Unit codes as stored on the product, e.g. "pcs", "strip". */
  baseUnit: string;
  packUnit?: string | null;
  className?: string;
}

export function QtyText({ qty, unitsPerPack, baseUnit, packUnit, className }: QtyProps) {
  const { t } = useTranslation();
  const { settings } = useSettings();
  const label = (unit: string) => t(`units.${unit}`, { defaultValue: unit });
  return (
    <span className={cn('tabular-nums', className)}>
      {formatQty(
        qty,
        { unitsPerPack, baseLabel: label(baseUnit), packLabel: packUnit ? label(packUnit) : null },
        settings.digits,
      )}
    </span>
  );
}

export function DateText({ date, className }: { date: Ymd; className?: string }) {
  const { settings } = useSettings();
  return <span className={className}>{formatDate(date, settings.language, settings.digits)}</span>;
}
