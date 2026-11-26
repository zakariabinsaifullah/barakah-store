import { Megaphone } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { NavLink } from 'react-router-dom';
import { ALERT_LIST_ROUTE, ALERT_SEVERITY } from '@/domain/alerts';
import { withDigits } from '@/domain/digits';
import { useAlerts } from '@/features/dashboard/useAlerts';
import { cn } from '@/lib/cn';
import { useSettings } from './settingsContext';

/** How long one notice stays, and how long it takes to slide away. */
const SHOW_MS = 4500;
const LEAVE_MS = 350;

const LOOK = {
  danger: 'border-danger/40 bg-danger/10 text-danger',
  warning: 'border-warning/50 bg-warning/10 text-warning',
  info: 'border-accent/40 bg-accent/10 text-accent',
} as const;

/**
 * Today's important notices in the top bar, one at a time: each slides in, stays a few
 * seconds, slides out, and the next one follows. Stops while the pointer is on it.
 * Clicking a notice opens its list.
 */
export function NoticeTicker() {
  const { t } = useTranslation();
  const { settings } = useSettings();
  const { groups } = useAlerts();
  const [index, setIndex] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const paused = useRef(false);
  const many = groups.length > 1;

  useEffect(() => {
    if (!many) return;
    let swap = 0;
    const timer = window.setInterval(() => {
      if (paused.current) return;
      setLeaving(true);
      swap = window.setTimeout(() => {
        setIndex((i) => i + 1);
        setLeaving(false);
      }, LEAVE_MS);
    }, SHOW_MS);
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(swap);
    };
  }, [many]);

  if (groups.length === 0) return null;
  const at = index % groups.length;
  const group = groups[at]!;
  const num = (n: number) => withDigits(String(n), settings.digits);
  const names = group.items
    .slice(0, 2)
    .map((a) => a.name)
    .filter(Boolean)
    .join(', ');

  return (
    <NavLink
      to={ALERT_LIST_ROUTE[group.kind]}
      aria-label={t('alerts.notices')}
      onMouseEnter={() => (paused.current = true)}
      onMouseLeave={() => (paused.current = false)}
      onFocus={() => (paused.current = true)}
      onBlur={() => (paused.current = false)}
      className={cn(
        'flex h-9 w-full max-w-md min-w-0 items-center gap-2.5 overflow-hidden rounded-full border pr-3 pl-3 transition-colors duration-500',
        LOOK[ALERT_SEVERITY[group.kind]],
      )}
    >
      <Megaphone className="size-4.5 shrink-0" aria-hidden />
      {/* The key restarts the slide-in for every new notice. */}
      <span
        key={`${at}-${group.kind}`}
        className={cn('min-w-0 flex-1 truncate', leaving ? 'notice-out' : 'notice-in')}
      >
        <span className="font-semibold">
          {t(`alerts.summary.${group.kind}`, { count: num(group.items.length) })}
        </span>
        {names && (
          <span className="ml-2 text-sm text-muted">
            {names}
            {group.items.length > 2 && ' …'}
          </span>
        )}
      </span>
      {many && (
        <span className="shrink-0 text-xs font-medium opacity-80">
          {num(at + 1)}/{num(groups.length)}
        </span>
      )}
    </NavLink>
  );
}
