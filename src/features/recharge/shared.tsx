import { useTranslation } from 'react-i18next';
import type { RechargeOperator } from '@/db/repos/rechargeRepo';
import { cn } from '@/lib/cn';

/** Each operator's own colour, used only as a small mark so the names are told apart at a glance. */
const DOT: Record<RechargeOperator, string> = {
  gp: 'bg-[#19aaf8]',
  robi: 'bg-[#e4002b]',
  airtel: 'bg-[#ed1c24]',
  banglalink: 'bg-[#f7941d]',
  teletalk: 'bg-[#7ac143]',
  other: 'bg-subtle',
};

export function OperatorDot({ operator, className }: { operator: string; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        'inline-block size-2.5 shrink-0 rounded-full',
        DOT[operator as RechargeOperator] ?? 'bg-subtle',
        className,
      )}
    />
  );
}

/** "গ্রামীণফোন" with its dot, and the account's own name when it has one. */
export function OperatorName({ operator, label }: { operator: string; label?: string | null }) {
  const { t } = useTranslation();
  return (
    <span className="inline-flex items-center gap-2">
      <OperatorDot operator={operator} />
      <span>
        {t(`recharge.operator.${operator}`, { defaultValue: operator })}
        {label && <span className="text-muted"> · {label}</span>}
      </span>
    </span>
  );
}

export const chip = (on: boolean) =>
  cn(
    'h-10 rounded-full border px-4 transition-colors',
    on
      ? 'border-primary bg-primary font-medium text-primary-fg'
      : 'border-line-strong bg-surface text-muted hover:bg-raised hover:text-ink',
  );

export const card = 'rounded-xl border border-line bg-surface shadow-card';

export type Period = 'today' | 'week' | 'month' | 'year' | 'all';
export const PERIODS: [Period, string][] = [
  ['today', 'sales.rangeToday'],
  ['week', 'sales.rangeWeek'],
  ['month', 'reports.thisMonth'],
  ['year', 'reports.thisYear'],
  ['all', 'sales.rangeAll'],
];
