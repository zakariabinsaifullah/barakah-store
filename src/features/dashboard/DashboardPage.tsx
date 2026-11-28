import { useQuery, useQueryClient } from '@tanstack/react-query';
import { openUrl } from '@tauri-apps/plugin-opener';
import {
  ArrowRight,
  Banknote,
  CircleCheck,
  EyeOff,
  HandCoins,
  type LucideIcon,
  MessageCircle,
  Phone,
  Pill,
  ShoppingCart,
  TrendingUp,
  UserPlus,
  Wallet,
} from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { useApp } from '@/app/appContext';
import { useSettings } from '@/app/settingsContext';
import { useSaleSettings, useShop } from '@/app/useShopData';
import { PageHeader } from '@/components/PageHeader';
import { PulseDot } from '@/components/PulseDot';
import { Button } from '@/components/ui/button';
import { DateText, MoneyText, QtyText } from '@/components/values';
import { fillWhatsappTemplate } from '@/config/settings';
import { dismissAlert, getTodayNumbers } from '@/db/repos/alertsRepo';
import { listCustomers, totalDue } from '@/db/repos/customersRepo';
import { listSales } from '@/db/repos/salesRepo';
import { type Alert, ALERT_LIST_ROUTE, type AlertKind, ALERT_SEVERITY } from '@/domain/alerts';
import { formatMonthYear } from '@/domain/dates';
import { withDigits } from '@/domain/digits';
import { formatTaka } from '@/domain/money';
import { telLink, whatsappLink } from '@/domain/phone';
import { cn } from '@/lib/cn';
import { useAlerts } from './useAlerts';
import { PhoneNumber } from '@/components/PhoneQr';
import { MfsDashboardCard } from '@/features/mfs/MfsExtras';
import { RechargeDashboardCard } from '@/features/recharge/RechargeExtras';

const DOT = { danger: 'bg-danger', warning: 'bg-warning', info: 'bg-accent' } as const;
const TINT = {
  accent: 'bg-accent/10 text-accent',
  success: 'bg-success/10 text-success',
  danger: 'bg-danger/10 text-danger',
  neutral: 'bg-raised text-muted',
} as const;
const card = 'rounded-xl border border-line bg-surface shadow-card';

/** One of today's numbers, with an icon so the row can be read at a glance. */
function Stat({
  icon: Icon,
  tone,
  label,
  alert,
  note,
  children,
}: {
  icon: LucideIcon;
  tone: keyof typeof TINT;
  label: string;
  /** Shows the pulsing red dot beside the label (money is owed). */
  alert?: boolean;
  note?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className={cn(card, 'flex items-center gap-4 p-4')}>
      <span
        className={cn('flex size-12 shrink-0 items-center justify-center rounded-xl', TINT[tone])}
      >
        <Icon className="size-6" strokeWidth={1.75} aria-hidden />
      </span>
      <div className="min-w-0">
        <p className="flex items-center gap-2 text-sm text-muted">
          {label}
          {alert && <PulseDot label={label} />}
        </p>
        <div className="text-2xl leading-tight font-semibold">{children}</div>
        {note && <p className="text-sm text-muted">{note}</p>}
      </div>
    </div>
  );
}

function AlertRow({ alert, onHide }: { alert: Alert; onHide: () => void }) {
  const { t } = useTranslation();
  const { settings } = useSettings();
  const sale = useSaleSettings();
  const shop = useShop();
  const open = (url: string | null) => {
    if (url) openUrl(url).catch(() => toast.error(t('ledger.openFailed')));
  };
  const reminder = fillWhatsappTemplate(sale.whatsappTemplate, {
    name: alert.name,
    shop: shop.name,
    balance: formatTaka(alert.amount ?? 0, settings.digits, { symbol: false }),
  });
  const isCustomer =
    alert.kind === 'promiseToday' || alert.kind === 'promiseMissed' || alert.kind === 'overLimit';
  const iconButton =
    'flex size-9 items-center justify-center rounded-lg text-muted hover:bg-raised hover:text-ink';

  return (
    <li className="flex items-center gap-2 border-b border-line px-5 py-2.5 last:border-b-0 hover:bg-raised">
      <Link to={alert.route} className="min-w-0 flex-1 hover:underline">
        <span className="font-medium">{alert.name || t(`alerts.body.${alert.kind}`)}</span>
        {alert.sub && <span className="ml-2 text-sm text-muted">{alert.sub}</span>}
      </Link>
      <span className="shrink-0 text-right text-sm">
        {alert.expiry && alert.qty !== undefined && (
          <span className="mr-3 text-muted">{formatMonthYear(alert.expiry, settings.digits)}</span>
        )}
        {alert.expiry && alert.qty === undefined && (
          <DateText date={alert.expiry} className="mr-3 text-muted" />
        )}
        {alert.qty !== undefined && alert.baseUnit && (
          <QtyText
            qty={alert.qty}
            unitsPerPack={alert.unitsPerPack ?? 1}
            baseUnit={alert.baseUnit}
            packUnit={alert.packUnit}
            className="font-medium"
          />
        )}
        {alert.amount != null && <MoneyText paisa={alert.amount} className="font-medium" />}
        {alert.kind === 'srVisit' && alert.phone && (
          <PhoneNumber phone={alert.phone} name={alert.name} className="text-muted" />
        )}
      </span>
      {alert.phone && (
        <>
          <button
            type="button"
            className={iconButton}
            title={t('ledger.call')}
            aria-label={t('ledger.call')}
            onClick={() => open(telLink(alert.phone as string))}
          >
            <Phone className="size-4" aria-hidden />
          </button>
          <button
            type="button"
            className={iconButton}
            title={t('ledger.whatsapp')}
            aria-label={t('ledger.whatsapp')}
            onClick={() => open(whatsappLink(alert.phone as string, isCustomer ? reminder : ''))}
          >
            <MessageCircle className="size-4" aria-hidden />
          </button>
        </>
      )}
      <button
        type="button"
        className={iconButton}
        title={t('alerts.hideToday')}
        aria-label={t('alerts.hideToday')}
        onClick={onHide}
      >
        <EyeOff className="size-4" aria-hidden />
      </button>
    </li>
  );
}

export function DashboardPage() {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { settings } = useSettings();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { groups, count, today } = useAlerts();
  const [picked, setPicked] = useState<AlertKind | null>(null);
  const num = (n: number) => withDigits(String(n), settings.digits);

  const { data: numbers } = useQuery({
    queryKey: ['today-numbers', today],
    queryFn: () => getTodayNumbers(ctx.db, today),
  });
  const { data: recent = [] } = useQuery({
    queryKey: ['sales', 'recent', today],
    queryFn: () => listSales(ctx.db, { from: today, limit: 6 }),
  });
  const { data: dues } = useQuery({
    queryKey: ['customers', 'due-summary'],
    queryFn: async () => ({
      total: await totalDue(ctx.db),
      people: (await listCustomers(ctx.db, { view: 'dues' })).length,
    }),
  });

  const hide = (alert: Alert) => {
    dismissAlert(ctx.db, alert.key, today)
      .then(() => queryClient.invalidateQueries({ queryKey: ['alerts'] }))
      .catch(() => toast.error(t('common.saveFailed')));
  };
  const n = numbers ?? {
    sales: 0,
    saleCount: 0,
    profit: 0,
    cashIn: 0,
    dueGiven: 0,
    dueCollected: 0,
    expenses: 0,
  };
  // The chosen kind of alert; falls back to the most urgent one that has items.
  const current = groups.find((g) => g.kind === picked) ?? groups[0];

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title={t('nav.dashboard')}
        actions={
          <>
            <Button variant="outline" onClick={() => navigate('/medicine')}>
              <Pill className="size-5" aria-hidden />
              {t('products.newMedicine')}
            </Button>
            <Button variant="outline" onClick={() => navigate('/customers')}>
              <UserPlus className="size-5" aria-hidden />
              {t('customers.new')}
            </Button>
            <Button variant="outline" onClick={() => navigate('/customers/dues')}>
              <HandCoins className="size-5" aria-hidden />
              {t('term.receiveDue')}
            </Button>
            <Button onClick={() => navigate('/sales/new')}>
              <ShoppingCart className="size-5" aria-hidden />
              {t('term.newSale')}
            </Button>
          </>
        }
      />

      <section aria-label={t('dashboard.todayNumbers')} className="grid grid-cols-5 gap-4">
        <Stat
          icon={ShoppingCart}
          tone="accent"
          label={t('dashboard.sales')}
          note={t('sales.count', { count: num(n.saleCount) })}
        >
          <MoneyText paisa={n.sales} />
        </Stat>
        <Stat
          icon={TrendingUp}
          tone="success"
          label={t('term.profit')}
          note={
            n.expenses > 0 && (
              <>
                {t('term.expense')} <MoneyText paisa={n.expenses} />
              </>
            )
          }
        >
          <MoneyText paisa={n.profit} className="text-success" />
        </Stat>
        <Stat icon={Banknote} tone="neutral" label={t('dashboard.cashIn')}>
          <MoneyText paisa={n.cashIn} />
        </Stat>
        <Stat
          icon={HandCoins}
          tone={n.dueGiven > 0 ? 'danger' : 'neutral'}
          label={t('dashboard.dueGiven')}
          alert={n.dueGiven > 0}
        >
          <MoneyText paisa={n.dueGiven} className={n.dueGiven > 0 ? 'text-danger' : ''} />
        </Stat>
        <Stat icon={Wallet} tone="neutral" label={t('dashboard.dueCollected')}>
          <MoneyText paisa={n.dueCollected} />
        </Stat>
      </section>

      <div className="mt-4 grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_22rem] gap-4">
        {/* ───────── today's alerts: pick a kind on the left, see its items on the right ───────── */}
        <section className={cn(card, 'flex min-h-0 flex-col overflow-hidden')}>
          <div className="flex items-baseline gap-3 border-b border-line px-5 py-3">
            <h2 className="text-lg font-semibold">{t('term.todayAlerts')}</h2>
            {count > 0 && (
              <span className="text-muted">{t('alerts.total', { count: num(count) })}</span>
            )}
          </div>
          {!current ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-14 text-center">
              <CircleCheck className="size-12 text-success" aria-hidden />
              <p className="text-lg font-medium">{t('alerts.none')}</p>
              <p className="text-muted">{t('alerts.noneHelp')}</p>
            </div>
          ) : (
            <div className="grid min-h-0 flex-1 grid-cols-[17rem_minmax(0,1fr)]">
              <div
                role="tablist"
                aria-orientation="vertical"
                className="overflow-y-auto border-r border-line p-2"
              >
                {groups.map((g) => {
                  const on = g.kind === current.kind;
                  return (
                    <button
                      key={g.kind}
                      type="button"
                      role="tab"
                      aria-selected={on}
                      onClick={() => setPicked(g.kind)}
                      className={cn(
                        'mb-1 flex min-h-11 w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors',
                        on ? 'bg-selected font-medium' : 'hover:bg-raised',
                      )}
                    >
                      <span
                        aria-hidden
                        className={cn(
                          'size-2.5 shrink-0 rounded-full',
                          DOT[ALERT_SEVERITY[g.kind]],
                        )}
                      />
                      <span className="min-w-0 flex-1">{t(`alerts.kind.${g.kind}`)}</span>
                      <span
                        className={cn(
                          'rounded-full px-2 text-sm font-semibold tabular-nums',
                          on ? 'bg-primary text-primary-fg' : 'bg-raised text-muted',
                        )}
                      >
                        {num(g.items.length)}
                      </span>
                    </button>
                  );
                })}
              </div>
              <div role="tabpanel" className="flex min-h-0 flex-col">
                <ul className="min-h-0 flex-1 overflow-y-auto">
                  {current.items.map((a) => (
                    <AlertRow key={a.key} alert={a} onHide={() => hide(a)} />
                  ))}
                </ul>
                <Link
                  to={ALERT_LIST_ROUTE[current.kind]}
                  className="flex items-center justify-end gap-2 border-t border-line px-5 py-2.5 text-sm font-medium text-accent hover:bg-raised"
                >
                  {t('alerts.seeList')}
                  <ArrowRight className="size-4" aria-hidden />
                </Link>
              </div>
            </div>
          )}
        </section>

        {/* ───────── right column: dues and the latest sales ───────── */}
        <div className="flex min-h-0 flex-col gap-4">
          <section className={cn(card, 'p-5')}>
            <p className="flex items-center gap-2 text-sm text-muted">
              {t('customers.totalDue')}
              {(dues?.total ?? 0) > 0 && <PulseDot label={t('customers.hasDue')} />}
            </p>
            <MoneyText paisa={dues?.total ?? 0} className="text-3xl font-bold text-danger" />
            <p className="text-sm text-muted">
              {t('dashboard.duePeople', { count: num(dues?.people ?? 0) })}
            </p>
            <Button
              variant="outline"
              className="mt-3 w-full"
              onClick={() => navigate('/customers/dues')}
            >
              <HandCoins className="size-5" aria-hidden />
              {t('term.receiveDue')}
            </Button>
          </section>

          <MfsDashboardCard />
          <RechargeDashboardCard />

          <section className={cn(card, 'flex min-h-0 flex-1 flex-col overflow-hidden')}>
            <h2 className="border-b border-line px-5 py-3 text-lg font-semibold">
              {t('dashboard.recentSales')}
            </h2>
            {recent.length === 0 ? (
              <p className="px-5 py-6 text-muted">{t('dashboard.noSalesToday')}</p>
            ) : (
              <ul className="min-h-0 flex-1 overflow-y-auto">
                {recent.map((s) => (
                  <li key={s.id} className="border-b border-line last:border-b-0">
                    <Link
                      to={`/sales/${s.id}`}
                      className="flex items-center gap-3 px-5 py-2.5 hover:bg-raised"
                    >
                      <span className="min-w-0 flex-1">
                        <span
                          className={cn(
                            'font-medium tabular-nums',
                            s.status === 'void' && 'line-through',
                          )}
                        >
                          {withDigits(s.invoice_no, settings.digits)}
                        </span>
                        <span className="block truncate text-sm text-muted">
                          {withDigits(s.sold_at.slice(11, 16), settings.digits)} ·{' '}
                          {s.customer_name ?? t('term.walkIn')}
                        </span>
                      </span>
                      <span className="text-right">
                        <MoneyText paisa={s.total} className="font-medium" />
                        {s.due > 0 && (
                          <span className="block text-sm text-danger">
                            {t('term.due')} <MoneyText paisa={s.due} />
                          </span>
                        )}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            <Link
              to="/sales/list"
              className="flex items-center justify-end gap-2 border-t border-line px-5 py-2.5 text-sm font-medium text-accent hover:bg-raised"
            >
              {t('nav.salesList')}
              <ArrowRight className="size-4" aria-hidden />
            </Link>
          </section>
        </div>
      </div>
    </div>
  );
}
