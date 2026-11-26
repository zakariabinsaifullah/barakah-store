import { CalendarDays, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { Popover } from 'radix-ui';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSettings } from '@/app/settingsContext';
import {
  formatDate,
  isValidYmd,
  lastDayOfMonth,
  monthName,
  todayDhaka,
  WEEK_ORDER,
  weekdayOf,
  type Ymd,
} from '@/domain/dates';
import { withDigits } from '@/domain/digits';
import { cn } from '@/lib/cn';

interface Props {
  /** "YYYY-MM-DD", or "" when no date is chosen. */
  value: Ymd | '';
  onChange: (value: Ymd | '') => void;
  /** Earliest and latest day that can be picked. */
  min?: Ymd;
  max?: Ymd;
  placeholder?: string;
  /** Shows a ✕ to clear the date. */
  clearable?: boolean;
  /** "plain" has no border: for use inside another control. */
  variant?: 'field' | 'plain';
  id?: string;
  'aria-label'?: string;
  className?: string;
  invalid?: boolean;
}

const pad = (n: number) => String(n).padStart(2, '0');
const navButton =
  'flex size-9 items-center justify-center rounded-lg text-muted hover:bg-raised hover:text-ink disabled:opacity-30';

/**
 * The app's own calendar: shows dates in the chosen language and digits, and the week
 * starts on Saturday, the same on every computer.
 */
export function DatePicker({
  value,
  onChange,
  min,
  max,
  placeholder,
  clearable,
  variant = 'field',
  id,
  className,
  invalid,
  ...rest
}: Props) {
  const { t } = useTranslation();
  const { settings } = useSettings();
  const today = todayDhaka();
  const [open, setOpen] = useState(false);
  // The month on screen, as "YYYY-MM".
  const [view, setView] = useState((value || today).slice(0, 7));
  const num = (n: number) => withDigits(String(n), settings.digits);

  const year = Number(view.slice(0, 4));
  const month = Number(view.slice(5, 7));
  const move = (months: number) => {
    const total = year * 12 + (month - 1) + months;
    setView(`${Math.floor(total / 12)}-${pad((total % 12) + 1)}`);
  };
  const days = lastDayOfMonth(year, month);
  // Empty cells before day 1 so it lands under its weekday (Saturday is the first column).
  const lead = WEEK_ORDER.indexOf(weekdayOf(`${view}-01`) as (typeof WEEK_ORDER)[number]);
  const allowed = (ymd: Ymd) => (!min || ymd >= min) && (!max || ymd <= max);
  const pick = (ymd: Ymd | '') => {
    onChange(ymd);
    setOpen(false);
  };

  const label =
    value && isValidYmd(value) ? formatDate(value, settings.language, settings.digits) : '';
  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        if (next) setView((value || today).slice(0, 7));
        setOpen(next);
      }}
    >
      <Popover.Trigger
        id={id}
        aria-label={rest['aria-label']}
        className={cn(
          'inline-flex h-10 items-center gap-2 text-left',
          variant === 'field'
            ? 'w-full rounded-lg border border-line-strong bg-surface px-3'
            : 'rounded-md px-2 font-medium hover:bg-raised',
          invalid && 'border-danger',
          className,
        )}
      >
        <CalendarDays className="size-4.5 shrink-0 text-muted" aria-hidden />
        <span className={cn('flex-1 whitespace-nowrap', !label && 'text-subtle')}>
          {label || placeholder || t('date.pick')}
        </span>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={6}
          className="z-[60] w-80 rounded-xl border border-line bg-surface p-3 shadow-xl"
        >
          <div className="flex items-center gap-1">
            <button
              type="button"
              className={navButton}
              onClick={() => move(-1)}
              aria-label={t('date.prevMonth')}
              title={t('date.prevMonth')}
            >
              <ChevronLeft className="size-5" aria-hidden />
            </button>
            <p className="flex-1 text-center font-semibold" aria-live="polite">
              {monthName(month, settings.language)} {num(year)}
            </p>
            <button
              type="button"
              className={navButton}
              onClick={() => move(1)}
              aria-label={t('date.nextMonth')}
              title={t('date.nextMonth')}
            >
              <ChevronRight className="size-5" aria-hidden />
            </button>
          </div>
          <div className="mt-1 flex items-center justify-center gap-1 text-sm text-muted">
            <button
              type="button"
              className="rounded-md px-2 py-1 hover:bg-raised"
              onClick={() => move(-12)}
            >
              ‹ {num(year - 1)}
            </button>
            <button
              type="button"
              className="rounded-md px-2 py-1 hover:bg-raised"
              onClick={() => move(12)}
            >
              {num(year + 1)} ›
            </button>
          </div>

          <div
            role="grid"
            aria-label={`${monthName(month, settings.language)} ${num(year)}`}
            className="mt-2"
          >
            <div role="row" className="grid grid-cols-7 text-center text-sm text-muted">
              {WEEK_ORDER.map((d) => (
                <span key={d} role="columnheader" className={cn('py-1', d === 5 && 'text-danger')}>
                  {t(`weekday.${d}`)}
                </span>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-0.5">
              {Array.from({ length: lead }, (_, i) => (
                <span key={`lead-${i}`} />
              ))}
              {Array.from({ length: days }, (_, i) => {
                const ymd = `${view}-${pad(i + 1)}`;
                const selected = ymd === value;
                return (
                  <button
                    key={ymd}
                    type="button"
                    role="gridcell"
                    aria-selected={selected}
                    aria-current={ymd === today ? 'date' : undefined}
                    disabled={!allowed(ymd)}
                    onClick={() => pick(ymd)}
                    className={cn(
                      'flex h-10 items-center justify-center rounded-lg tabular-nums transition-colors disabled:cursor-not-allowed disabled:text-subtle disabled:opacity-50',
                      selected
                        ? 'bg-primary font-semibold text-primary-fg'
                        : ymd === today
                          ? 'font-semibold text-accent ring-1 ring-accent hover:bg-selected'
                          : 'hover:bg-raised',
                    )}
                  >
                    {num(i + 1)}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-2 flex items-center gap-2 border-t border-line pt-2">
            <button
              type="button"
              disabled={!allowed(today)}
              onClick={() => pick(today)}
              className="rounded-lg px-3 py-1.5 text-sm font-medium text-accent hover:bg-raised disabled:opacity-40"
            >
              {t('sales.rangeToday')}
            </button>
            {clearable && value && (
              <button
                type="button"
                onClick={() => pick('')}
                className="ml-auto inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-sm text-muted hover:bg-raised"
              >
                <X className="size-4" aria-hidden />
                {t('common.clear')}
              </button>
            )}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** A date picker with a label above it, like the other form fields. */
export function DateField({
  label,
  required,
  hint,
  error,
  className,
  ...props
}: Props & { label: string; required?: boolean; hint?: string; error?: string }) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1 block text-sm font-medium text-muted">
        {label}
        {required && <span className="text-danger"> *</span>}
      </label>
      <DatePicker id={id} invalid={!!error} {...props} />
      {error ? (
        <p role="alert" className="mt-1 text-sm text-danger">
          {t(error)}
        </p>
      ) : (
        hint && <p className="mt-1 text-sm text-subtle">{hint}</p>
      )}
    </div>
  );
}
