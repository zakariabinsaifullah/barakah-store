import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Ban, Plus, SmartphoneCharging } from 'lucide-react';
import { type ReactNode, useDeferredValue, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { useApp } from '@/app/appContext';
import { useSettings } from '@/app/settingsContext';
import { useSave } from '@/app/useSave';
import { DeleteDialog } from '@/components/DeleteDialog';
import { EmptyState } from '@/components/EmptyState';
import { PageHeader } from '@/components/PageHeader';
import { PhoneNumber } from '@/components/PhoneQr';
import { SearchBox } from '@/components/SearchBox';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CheckField } from '@/components/ui/field';
import { Select } from '@/components/ui/select';
import { DateText, MoneyText } from '@/components/values';
import { type Column, VirtualTable } from '@/components/VirtualTable';
import {
  listRechargeAccounts,
  listRechargeTxns,
  RECHARGE_OPERATORS,
  type RechargeOperator,
  rechargeSummary,
  type RechargeTxnRow,
  type RechargeTxnType,
  voidRechargeTxn,
} from '@/db/repos/rechargeRepo';
import { addDays, dhakaDateOf, todayDhaka } from '@/domain/dates';
import { withDigits } from '@/domain/digits';
import { formatTaka } from '@/domain/money';
import { cn } from '@/lib/cn';
import { card, chip, OperatorDot, type Period, PERIODS } from './shared';

const TYPES: RechargeTxnType[] = ['recharge', 'buy', 'adjustment'];

/** "রিচার্জ লিস্ট": every Flexiload entry, with totals for the chosen period. */
export function RechargeListPage() {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { settings } = useSettings();
  const { save } = useSave();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [period, setPeriod] = useState<Period>('today');
  const [operator, setOperator] = useState<'' | RechargeOperator>('');
  const [type, setType] = useState<'' | RechargeTxnType>('');
  const [voiding, setVoiding] = useState<RechargeTxnRow | null>(null);
  /** Cancelled entries stay in the records; this only keeps them out of the way. */
  const [hideVoided, setHideVoided] = useState(true);
  const term = useDeferredValue(search);
  const today = todayDhaka();
  const from =
    period === 'today'
      ? today
      : period === 'week'
        ? addDays(today, -6)
        : period === 'month'
          ? `${today.slice(0, 8)}01`
          : period === 'year'
            ? `${today.slice(0, 4)}-01-01`
            : undefined;

  const { data: rows = [] } = useQuery({
    queryKey: ['recharge', 'txns', from, operator, type, term],
    queryFn: () =>
      listRechargeTxns(ctx.db, {
        from,
        operator: operator || undefined,
        type: type || undefined,
        search: term,
      }),
    placeholderData: keepPreviousData,
  });
  const { data: sum } = useQuery({
    queryKey: ['recharge', 'summary', from, operator],
    queryFn: () => rechargeSummary(ctx.db, { from, operator: operator || undefined }),
  });
  const { data: accounts = [] } = useQuery({
    queryKey: ['recharge', 'accounts', 'all'],
    queryFn: () => listRechargeAccounts(ctx.db, { includeInactive: true }),
  });
  const operatorsInUse = RECHARGE_OPERATORS.filter((o) => accounts.some((a) => a.operator === o));
  const num = (n: number | string) => withDigits(String(n), settings.digits);

  const stats: [string, ReactNode, string?][] = [
    [
      t('recharge.total'),
      <MoneyText key="r" paisa={sum?.recharged ?? 0} className="text-2xl font-semibold" />,
    ],
    [
      t('recharge.count'),
      <span key="c" className="text-2xl font-semibold">
        {num(sum?.count ?? 0)}
      </span>,
    ],
    [
      t('mfs.earned'),
      <MoneyText
        key="e"
        paisa={sum?.commissionEst ?? 0}
        className="text-2xl font-semibold text-success"
      />,
    ],
    [
      t('recharge.loadBought'),
      <MoneyText key="b" paisa={sum?.loadBought ?? 0} className="text-2xl font-semibold" />,
      sum && sum.loadBought > 0
        ? `${t('recharge.cost')} ${formatTaka(sum.loadCost, settings.digits)}`
        : undefined,
    ],
  ];

  const dash = <span className="text-subtle">—</span>;
  const columns: Column<RechargeTxnRow>[] = [
    {
      key: 'time',
      header: t('common.date'),
      width: 'minmax(9rem, 1fr)',
      render: (r) => (
        <div>
          <DateText date={dhakaDateOf(r.txn_at)} />
          <p className="text-sm text-muted tabular-nums">{num(r.txn_at.slice(11, 16))}</p>
        </div>
      ),
    },
    {
      key: 'type',
      header: t('mfs.type'),
      width: 'minmax(9rem, 1.2fr)',
      render: (r) => (
        <div>
          <span className="inline-flex items-center gap-2 font-medium">
            <OperatorDot operator={r.operator} />
            {t(`recharge.txn.${r.txn_type}`)}
          </span>
          <p className="text-sm text-muted">
            {t(`recharge.operator.${r.operator}`, { defaultValue: r.operator })}
          </p>
        </div>
      ),
    },
    {
      key: 'who',
      header: t('recharge.who'),
      width: 'minmax(12rem, 1.8fr)',
      render: (r) =>
        r.txn_type === 'buy' ? (
          <div>
            <p>{r.company_name ?? '—'}</p>
            {r.sr_name && <p className="text-sm text-muted">{r.sr_name}</p>}
          </div>
        ) : r.customer_phone ? (
          <div>
            <PhoneNumber phone={r.customer_phone} name={r.customer_name} />
            {r.customer_name && <p className="text-sm text-muted">{r.customer_name}</p>}
          </div>
        ) : (
          <span className="text-muted">{r.note ?? '—'}</span>
        ),
    },
    {
      key: 'amount',
      header: t('term.amount'),
      width: 'minmax(7rem, 1fr)',
      align: 'right',
      render: (r) => (
        <div>
          <MoneyText paisa={r.amount} className="font-medium" />
          {r.due_amount > 0 && (
            <p className="text-sm text-danger">
              {t('term.due')} <MoneyText paisa={r.due_amount} />
            </p>
          )}
        </div>
      ),
    },
    {
      key: 'balance',
      header: t('recharge.balanceChange'),
      width: 'minmax(7rem, 1fr)',
      align: 'right',
      render: (r) => (
        <MoneyText
          paisa={r.balance_delta}
          className={r.balance_delta > 0 ? 'text-success' : 'text-danger'}
        />
      ),
    },
    {
      key: 'cash',
      header: t('mfs.cashChange'),
      width: 'minmax(7rem, 1fr)',
      align: 'right',
      render: (r) =>
        r.cash_delta ? (
          <MoneyText
            paisa={r.cash_delta}
            className={r.cash_delta > 0 ? 'text-success' : 'text-danger'}
          />
        ) : (
          dash
        ),
    },
    {
      key: 'act',
      header: '',
      width: '7rem',
      align: 'right',
      render: (r) =>
        r.voided ? (
          <Badge tone="danger">{t('mfs.voided')}</Badge>
        ) : (
          <button
            type="button"
            title={t('mfs.void')}
            aria-label={t('mfs.void')}
            onClick={() => setVoiding(r)}
            className="inline-flex size-8 items-center justify-center rounded-md text-muted hover:bg-raised hover:text-danger"
          >
            <Ban className="size-4.5" aria-hidden />
          </button>
        ),
    },
  ];

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title={t('nav.rechargeList')}
        actions={
          <Button onClick={() => navigate('/recharge/new')}>
            <Plus className="size-5" aria-hidden />
            {t('nav.rechargeNew')}
          </Button>
        }
      />
      <div role="group" aria-label={t('reports.period')} className="mb-3 flex flex-wrap gap-2">
        {PERIODS.map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={period === value}
            onClick={() => setPeriod(value)}
            className={chip(period === value)}
          >
            {t(label)}
          </button>
        ))}
      </div>
      <section className="mb-4 grid grid-cols-4 gap-4">
        {stats.map(([label, value, help]) => (
          <div key={label} className={cn(card, 'px-5 py-4')}>
            <p className="text-sm text-muted">{label}</p>
            <div className="mt-1">{value}</div>
            {help && <p className="text-sm text-subtle">{help}</p>}
          </div>
        ))}
      </section>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <SearchBox
          value={search}
          onChange={setSearch}
          placeholder={t('recharge.searchPlaceholder')}
          className="w-96"
        />
        <Select
          aria-label={t('mfs.type')}
          value={type}
          onChange={(e) => setType(e.target.value as '' | RechargeTxnType)}
          wrapperClassName="w-52"
        >
          <option value="">{t('mfs.allTypes')}</option>
          {TYPES.map((v) => (
            <option key={v} value={v}>
              {t(`recharge.txn.${v}`)}
            </option>
          ))}
        </Select>
        <CheckField
          label={t('mfs.hideVoided')}
          checked={hideVoided}
          onChange={(e) => setHideVoided(e.target.checked)}
        />
        {/* Filter tabs sit on the right; search stays on the left. */}
        <div role="group" className="ml-auto flex flex-wrap justify-end gap-2">
          <button
            type="button"
            aria-pressed={operator === ''}
            onClick={() => setOperator('')}
            className={chip(operator === '')}
          >
            {t('products.filterAll')}
          </button>
          {operatorsInUse.map((o) => (
            <button
              key={o}
              type="button"
              aria-pressed={operator === o}
              onClick={() => setOperator(o)}
              className={chip(operator === o)}
            >
              {t(`recharge.operator.${o}`)}
            </button>
          ))}
        </div>
      </div>
      <VirtualTable
        rows={hideVoided ? rows.filter((r) => !r.voided) : rows}
        columns={columns}
        getKey={(r) => r.id}
        empty={
          <EmptyState
            icon={SmartphoneCharging}
            title={t(search || operator || type ? 'common.nothingFound' : 'recharge.empty')}
            help={search || operator || type ? undefined : t('recharge.emptyHelp')}
          />
        }
      />
      <DeleteDialog
        open={!!voiding}
        onOpenChange={(open) => !open && setVoiding(null)}
        title={t('recharge.voidTitle')}
        description={t('recharge.voidBody')}
        confirmLabel={t('mfs.void')}
        onConfirm={() => {
          if (voiding) void save(() => voidRechargeTxn(ctx, voiding.id), 'mfs.voidDone');
        }}
      />
    </div>
  );
}
