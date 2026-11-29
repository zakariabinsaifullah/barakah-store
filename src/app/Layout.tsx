import {
  Bell,
  ChevronDown,
  CloudCheck,
  CloudOff,
  DatabaseBackup,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Sun,
  TriangleAlert,
} from 'lucide-react';
import { Popover } from 'radix-ui';
import { useQuery } from '@tanstack/react-query';
import { Suspense, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { useBackupNow, useBackupState } from '@/backup/useBackup';
import { PulseDot } from '@/components/PulseDot';
import { DateText } from '@/components/values';
import { useAlerts } from '@/features/dashboard/useAlerts';
import { ALERT_LIST_ROUTE, ALERT_SEVERITY } from '@/domain/alerts';
import { countNewInbox } from '@/db/repos/bridgeRepo';
import { withDigits } from '@/domain/digits';
import { APP_NAME, APP_NAME_BN } from '@/config/app';
import type { DisplaySettings } from '@/config/settings';
import { dhakaDateOf } from '@/domain/dates';
import { cn } from '@/lib/cn';
import { isDialogOpen } from '@/lib/dom';
import { currentSyncManager } from '@/sync/manager';
import { useSync } from '@/sync/useSync';
import { totalDue } from '@/db/repos/customersRepo';
import { useApp } from './appContext';
import { INBOX_PATH, NAV_ITEMS, type NavItem } from './nav';
import { GlobalSearch } from './GlobalSearch';
import { UpdateChip } from '@/features/update/UpdateChip';
import { NoticeTicker } from './NoticeTicker';
import { useSettings } from './settingsContext';
import { TopStrip } from './TopStrip';
import { BridgeRunner, InboxChip } from '@/bridge/BridgeParts';

const itemClass = (active: boolean) =>
  cn(
    'relative flex min-h-10 items-center gap-3 rounded-lg px-3 py-1.5 transition-colors',
    active
      ? 'bg-sidebar-active font-medium text-white'
      : 'text-sidebar-muted hover:bg-sidebar-hover hover:text-white',
  );

const DUES_PATH = '/customers/dues';

function SidebarItem({
  item,
  collapsed,
  hasDue,
}: {
  item: NavItem;
  collapsed: boolean;
  /** Some customer owes money: the বাকি menu gets a pulsing red dot. */
  hasDue: boolean;
}) {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const Icon = item.icon;
  const children = item.children;
  const open = !!children && (pathname === item.path || pathname.startsWith(`${item.path}/`));
  // With the sub-menu open, the sub-item shows where you are; the parent is only lit.
  const parentLit = open && !collapsed;

  return (
    <div>
      <NavLink
        to={children?.[0]?.path ?? item.path}
        end={item.path === '/' || !!children}
        title={collapsed ? t(item.labelKey) : undefined}
        aria-expanded={children ? open : undefined}
        className={({ isActive }) =>
          parentLit ? cn(itemClass(false), 'text-white') : itemClass(isActive || open)
        }
      >
        {({ isActive }) => (
          <>
            {(isActive || open) && !parentLit && (
              <span
                aria-hidden
                className="absolute top-2 bottom-2 left-0 w-1 rounded-full bg-accent"
              />
            )}
            <Icon className="size-5 shrink-0" strokeWidth={1.75} aria-hidden />
            {!collapsed && <span className="flex-1">{t(item.labelKey)}</span>}
            {item.path === INBOX_PATH && <InboxCount collapsed={collapsed} />}
            {hasDue && !open && children?.some((c) => c.path === DUES_PATH) && (
              <PulseDot
                label={t('customers.hasDue')}
                className={collapsed ? 'absolute top-2 right-2' : ''}
              />
            )}
            {!collapsed && children && (
              <ChevronDown
                className={cn('size-4 transition-transform', open ? '' : '-rotate-90')}
                aria-hidden
              />
            )}
          </>
        )}
      </NavLink>
      {open && !collapsed && children && (
        <div className="mt-1 ml-5 space-y-1 border-l border-sidebar-line pl-3">
          {children.map((child) => (
            <NavLink
              key={child.path}
              to={child.path}
              end
              className={({ isActive }) => cn(itemClass(isActive), 'min-h-9 text-[0.95rem]')}
            >
              <span className="flex-1">{t(child.labelKey)}</span>
              {hasDue && child.path === DUES_PATH && <PulseDot label={t('customers.hasDue')} />}
            </NavLink>
          ))}
        </div>
      )}
    </div>
  );
}

function Sidebar() {
  const { t } = useTranslation();
  const { settings } = useSettings();
  const [collapsed, setCollapsed] = useState(false);
  const { ctx } = useApp();
  const { data: due = 0 } = useQuery({
    queryKey: ['customers', 'totalDue'],
    queryFn: () => totalDue(ctx.db),
  });
  const Toggle = collapsed ? PanelLeftOpen : PanelLeftClose;
  const toggleLabel = t(collapsed ? 'nav.expand' : 'nav.collapse');
  const name = settings.language === 'bn' ? APP_NAME_BN : APP_NAME;

  return (
    <aside
      className={cn(
        'flex shrink-0 flex-col border-r border-sidebar-line bg-sidebar text-sidebar-fg transition-[width]',
        collapsed ? 'w-17' : 'w-60',
      )}
    >
      <div className="flex min-h-16 items-center gap-3 border-b border-sidebar-line px-4">
        <span
          aria-hidden
          className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent text-lg font-bold text-white"
        >
          {name.charAt(0)}
        </span>
        {!collapsed && <span className="text-lg font-semibold text-white">{name}</span>}
      </div>
      <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-3">
        {NAV_ITEMS.map((item) => (
          <SidebarItem key={item.path} item={item} collapsed={collapsed} hasDue={due > 0} />
        ))}
      </nav>
      <button
        type="button"
        onClick={() => setCollapsed((c) => !c)}
        title={toggleLabel}
        aria-label={toggleLabel}
        className="m-3 flex min-h-10 items-center gap-3 rounded-lg px-3 text-sidebar-muted transition-colors hover:bg-sidebar-hover hover:text-white"
      >
        <Toggle className="size-5 shrink-0" strokeWidth={1.75} aria-hidden />
        {!collapsed && <span>{toggleLabel}</span>}
      </button>
    </aside>
  );
}

/** Shows when the last backup was taken; amber when it is missing or old. Click = back up now. */
function BackupChip() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const state = useBackupState();
  const { run, busy } = useBackupNow();
  const Icon = state.stale ? TriangleAlert : DatabaseBackup;
  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => (state.dir ? void run() : navigate('/settings?tab=backup'))}
      title={t(state.dir ? 'backup.now' : 'backup.setUp')}
      className={cn(
        'inline-flex min-h-9 items-center gap-2 rounded-full border px-3 text-sm transition-colors hover:bg-raised',
        state.stale ? 'border-warning/50 bg-warning/10 text-warning' : 'border-line text-muted',
      )}
    >
      <Icon className="size-4" aria-hidden />
      {!state.dir ? (
        t('backup.notSet')
      ) : state.lastAt ? (
        <>
          {t('term.backup')}: <DateText date={dhakaDateOf(state.lastAt)} />
        </>
      ) : (
        t('backup.never')
      )}
    </button>
  );
}

const ALERT_DOT = { danger: 'bg-danger', warning: 'bg-warning', info: 'bg-accent' } as const;

/**
 * Bell with today's alert count. Clicking it opens a summary: one line per kind of alert,
 * each linking to the list behind it.
 */
function AlertBell() {
  const { t } = useTranslation();
  const { settings } = useSettings();
  const { groups, count } = useAlerts();
  const [open, setOpen] = useState(false);
  const num = (n: number) => withDigits(String(n), settings.digits);
  const label = t('alerts.bell', { count: num(count) });
  const linkClass = 'flex items-start gap-3 px-4 py-2.5 transition-colors hover:bg-raised';

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        title={label}
        aria-label={label}
        className="relative flex size-9 items-center justify-center rounded-lg border border-line text-muted transition-colors hover:bg-raised hover:text-ink data-[state=open]:bg-raised data-[state=open]:text-ink"
      >
        <Bell className="size-4.5" aria-hidden />
        {count > 0 && (
          <span className="absolute -top-1.5 -right-1.5 min-w-5 rounded-full bg-danger px-1 text-center text-xs leading-5 font-semibold text-white">
            {num(Math.min(count, 99))}
          </span>
        )}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={8}
          className="z-50 flex max-h-[75vh] w-96 flex-col overflow-hidden rounded-xl border border-line bg-surface shadow-xl"
        >
          <div className="flex items-baseline gap-3 border-b border-line px-4 py-3">
            <h2 className="flex-1 font-semibold">{t('term.todayAlerts')}</h2>
            {count > 0 && (
              <span className="text-sm text-muted">{t('alerts.total', { count: num(count) })}</span>
            )}
          </div>
          {groups.length === 0 ? (
            <p className="px-4 py-6 text-center text-muted">{t('alerts.none')}</p>
          ) : (
            <ul className="min-h-0 flex-1 overflow-y-auto">
              {groups.map((g) => {
                // A few names so the line says what it is about, not just how many.
                const names = g.items
                  .slice(0, 3)
                  .map((a) => a.name)
                  .filter(Boolean)
                  .join(', ');
                return (
                  <li key={g.kind} className="border-b border-line last:border-b-0">
                    <NavLink
                      to={ALERT_LIST_ROUTE[g.kind]}
                      onClick={() => setOpen(false)}
                      className={linkClass}
                    >
                      <span
                        aria-hidden
                        className={cn(
                          'mt-2 size-2.5 shrink-0 rounded-full',
                          ALERT_DOT[ALERT_SEVERITY[g.kind]],
                        )}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="font-medium">{t(`alerts.kind.${g.kind}`)}</span>
                        <span className="block truncate text-sm text-muted">
                          {names || t(`alerts.body.${g.kind}`)}
                          {g.items.length > 3 && ' …'}
                        </span>
                      </span>
                      <span className="rounded-full bg-raised px-2 text-sm font-semibold tabular-nums">
                        {num(g.items.length)}
                      </span>
                      <ChevronDown className="mt-1.5 size-4 -rotate-90 text-subtle" aria-hidden />
                    </NavLink>
                  </li>
                );
              })}
            </ul>
          )}
          <NavLink
            to="/"
            onClick={() => setOpen(false)}
            className="border-t border-line px-4 py-2.5 text-center text-sm font-medium text-accent hover:bg-raised"
          >
            {t('alerts.openDashboard')}
          </NavLink>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

const SYNC_LOOK = {
  off: ['border-line text-muted', CloudOff],
  signedOut: ['border-warning/50 bg-warning/10 text-warning', CloudOff],
  idle: ['border-line text-muted', CloudCheck],
  syncing: ['border-line text-accent', RefreshCw],
  offline: ['border-warning/50 bg-warning/10 text-warning', CloudOff],
  quota: ['border-warning/50 bg-warning/10 text-warning', TriangleAlert],
  error: ['border-danger/50 bg-danger/10 text-danger', TriangleAlert],
} as const;

/** Cloud sync at a glance. Click = sync now (or go to Settings when it is not set up). */
function SyncChip() {
  const { t } = useTranslation();
  const { settings } = useSettings();
  const navigate = useNavigate();
  const sync = useSync();
  const [look, Icon] = SYNC_LOOK[sync.clockWrong ? 'error' : sync.status];
  const ready = sync.enabled && !!sync.email;
  const pending = withDigits(String(sync.pending), settings.digits);
  return (
    <button
      type="button"
      onClick={() =>
        ready ? void currentSyncManager()?.syncNow() : navigate('/settings?tab=backup')
      }
      title={t(ready ? 'term.syncNow' : 'topbar.syncOffHelp')}
      className={cn(
        'inline-flex min-h-9 items-center gap-2 rounded-full border px-3 text-sm transition-colors hover:bg-raised',
        look,
      )}
    >
      <Icon className={cn('size-4', sync.status === 'syncing' && 'animate-spin')} aria-hidden />
      {sync.clockWrong
        ? t('sync.chip.clock')
        : sync.status === 'idle' && sync.pending === 0
          ? t('sync.chip.done')
          : sync.status === 'off'
            ? t('topbar.syncOff')
            : sync.status === 'idle' || sync.status === 'offline'
              ? t(`sync.chip.${sync.status === 'idle' ? 'pending' : 'offline'}`, { count: pending })
              : t(`sync.status.${sync.status}`)}
    </button>
  );
}

function Topbar() {
  const { t } = useTranslation();
  const { settings, update } = useSettings();

  const change = (patch: Partial<DisplaySettings>) => {
    update(patch).catch(() => toast.error(t('common.saveFailed')));
  };
  const dark = settings.theme === 'dark';
  const ThemeIcon = dark ? Sun : Moon;
  const themeLabel = t(dark ? 'topbar.themeToLight' : 'topbar.themeToDark');

  return (
    <header className="flex min-h-16 items-center gap-3 border-b border-line bg-surface px-6">
      {/* Search the whole shop, right after the logo; notices follow it. */}
      <GlobalSearch />
      <div className="flex min-w-0 flex-1 justify-start">
        <NoticeTicker />
      </div>
      <InboxChip />
      <UpdateChip />
      <BackupChip />
      <AlertBell />
      <SyncChip />
      <button
        type="button"
        onClick={() => change({ theme: dark ? 'light' : 'dark' })}
        title={themeLabel}
        aria-label={themeLabel}
        className="flex size-9 items-center justify-center rounded-lg border border-line text-muted transition-colors hover:bg-raised hover:text-ink"
      >
        <ThemeIcon className="size-4.5" aria-hidden />
      </button>
      <div
        role="group"
        aria-label={t('topbar.language')}
        className="flex rounded-lg border border-line bg-raised p-0.5"
      >
        {(['bn', 'en'] as const).map((lang) => (
          <button
            key={lang}
            type="button"
            aria-pressed={settings.language === lang}
            onClick={() => change({ language: lang })}
            className={cn(
              'min-h-8 rounded-md px-3 text-sm font-medium transition-colors',
              settings.language === lang
                ? 'bg-primary text-primary-fg'
                : 'text-muted hover:text-ink',
            )}
          >
            {lang === 'bn' ? 'বাংলা' : 'EN'}
          </button>
        ))}
      </div>
    </header>
  );
}

/** New SMS texts waiting in the inbox: a number on its menu (a dot when the menu is narrow). */
function InboxCount({ collapsed }: { collapsed: boolean }) {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { settings } = useSettings();
  const { data: count = 0 } = useQuery({
    queryKey: ['bridge', 'inbox', 'count'],
    queryFn: () => countNewInbox(ctx.db),
  });
  if (count === 0) return null;
  const label = t('bridge.inboxNew', { count: withDigits(String(count), settings.digits) });
  return collapsed ? (
    <span
      role="status"
      aria-label={label}
      title={label}
      className="absolute top-2 right-2 size-2.5 rounded-full bg-accent"
    />
  ) : (
    <span
      role="status"
      aria-label={label}
      title={label}
      className="rounded-full bg-accent px-2 py-0.5 text-xs font-semibold text-white tabular-nums"
    >
      {withDigits(String(count > 99 ? '99+' : count), settings.digits)}
    </span>
  );
}

export function Layout() {
  const navigate = useNavigate();
  // F2 = new sale, F9 = receive a due, from anywhere in the app.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Not while a form window is open: the key would pull the page away from under it.
      if ((e.key === 'F2' || e.key === 'F9') && (e.repeat || isDialogOpen())) {
        e.preventDefault();
        return;
      }
      if (e.key === 'F2') {
        e.preventDefault();
        navigate('/sales/new');
      } else if (e.key === 'F9') {
        e.preventDefault();
        navigate('/customers/dues');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate]);

  return (
    <div className="flex h-screen flex-col overflow-hidden">
      <TopStrip />
      <div className="flex min-h-0 flex-1">
        <Sidebar />
        <div className="flex min-w-0 flex-1 flex-col">
          <Topbar />
          <main className="min-h-0 flex-1 overflow-y-auto p-6">
            <BridgeRunner />
            {/* Some screens are loaded the first time they are opened. */}
            <Suspense fallback={null}>
              <Outlet />
            </Suspense>
          </main>
        </div>
      </div>
    </div>
  );
}
