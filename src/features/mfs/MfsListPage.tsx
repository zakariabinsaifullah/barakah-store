import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Ban, Plus, Smartphone } from 'lucide-react';
import { type ReactNode, useDeferredValue, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { useApp } from '@/app/appContext';
import { useSettings } from '@/app/settingsContext';
import { useSave } from '@/app/useSave';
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
  listMfsAccounts,
  listMfsTxns,
  MFS_PROVIDERS,
  type MfsProvider,
  mfsSummary,
  type MfsTxnRow,
  type MfsTxnType,
  voidMfsTxn,
} from '@/db/repos/mfsRepo';
import { addDays, dhakaDateOf, todayDhaka } from '@/domain/dates';
import { withDigits } from '@/domain/digits';
import { cn } from '@/lib/cn';
import { card, chip, ProviderDot } from './shared';
import { DeleteDialog } from '@/components/DeleteDialog';

type Period = 'today' | 'week' | 'month' | 'year' | 'all';
const PERIODS: [Period, string][] = [
  ['today', 'sales.rangeToday'],
  ['week', 'sales.rangeWeek'],
  ['month', 'reports.thisMonth'],
  ['year', 'reports.thisYear'],
  ['all', 'sales.rangeAll'],
];
const TYPES: MfsTxnType[] = [
  'cash_in',
  'cash_out',
  'send_money',
  'b2b_buy',
  'b2b_return',
  'agent_payment',
  'agent_receipt',
  'commission',
  'adjustment',
  'transfer',
];

/** "লেনদেন লিস্ট": every mobile-banking entry, with totals for the chosen period. */
export function MfsListPage() {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { settings } = useSettings();
  const { save } = useSave();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [period, setPeriod] = useState<Period>('today');
  const [provider, setProvider] = useState<'' | MfsProvider>('');
  const [type, setType] = useState<'' | MfsTxnType>('');
  const [voiding, setVoiding] = useState<MfsTxnRow | null>(null);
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
    queryKey: ['mfs', 'txns', from, provider, type, term],
    queryFn: () =>
      listMfsTxns(ctx.db, {
        from,
        provider: provider || undefined,
        type: type || undefined,
        search: term,
      }),
    placeholderData: keepPreviousData,
  });
  const { data: sum } = useQuery({
    queryKey: ['mfs', 'summary', from, provider],
    queryFn: () => mfsSummary(ctx.db, { from, provider: provider || undefined }),
  });
  const num = (n: number | string) => withDigits(String(n), settings.digits);
  const { data: accounts = [] } = useQuery({
    queryKey: ['mfs', 'accounts', 'all'],
    queryFn: () => listMfsAccounts(ctx.db, { includeInactive: true }),
  });
  const providersInUse = MFS_PROVIDERS.filter((p) => accounts.some((a) => a.provider === p));

  const stats: [string, ReactNode, string?][] = [
    [
      t('mfs.txn.cash_in'),
      <MoneyText key="i" paisa={sum?.cashIn ?? 0} className="text-2xl font-semibold" />,
    ],
    [
      t('mfs.txn.cash_out'),
      <MoneyText key="o" paisa={sum?.cashOut ?? 0} className="text-2xl font-semibold" />,
    ],
    [
      t('mfs.txn.send_money'),
      <MoneyText key="s" paisa={sum?.sendMoney ?? 0} className="text-2xl font-semibold" />,
    ],
    [
      t('mfs.earned'),
      <MoneyText
        key="e"
        paisa={(sum?.commissionEst ?? 0) + (sum?.charges ?? 0)}
        className="text-2xl font-semibold text-success"
      />,
      t('mfs.earnedHelp'),
    ],
    [
      t('mfs.count'),
      <span key="c" className="text-2xl font-semibold">
        {num(sum?.count ?? 0)}
      </span>,
    ],
  ];

  const dash = <span className="text-subtle">—</span>;
  const columns: Column<MfsTxnRow>[] = [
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
            {r.provider && <ProviderDot provider={r.provider} />}
            {t(`mfs.txn.${r.txn_type}`)}
          </span>
          {r.provider && (
            <p className="text-sm text-muted">
              {t(`mfs.provider.${r.provider}`)} ·{' '}
              {t(`mfs.accountType.${r.account_type ?? 'agent'}`)}
            </p>
          )}
        </div>
      ),
    },
    {
      key: 'customer',
      header: t('mfs.who'),
      width: 'minmax(11rem, 1.6fr)',
      render: (r) =>
        r.company_name ? (
          <div>
            <p>{r.company_name}</p>
            {r.sr_name && <p className="text-sm text-muted">{r.sr_name}</p>}
          </div>
        ) : r.customer_name || r.customer_phone ? (
          <div>
            {r.customer_name && <p>{r.customer_name}</p>}
            {r.customer_phone && (
              <PhoneNumber phone={r.customer_phone} name={r.customer_name} className="text-muted" />
            )}
          </div>
        ) : (
          dash
        ),
    },
    {
      key: 'trx',
      header: t('mfs.trxId'),
      width: 'minmax(7rem, 1fr)',
      render: (r) =>
        r.trx_id ? (
          <span className="text-muted">{r.trx_id}</span>
        ) : r.note ? (
          <span className="text-muted">{r.note}</span>
        ) : (
          dash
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
          {r.due_amount > 0 && !r.company_name && (
            <p className="text-sm text-danger">
              {t('term.due')} <MoneyText paisa={r.due_amount} />
            </p>
          )}
        </div>
      ),
    },
    {
      key: 'wallet',
      header: t('mfs.walletChange'),
      width: 'minmax(7rem, 1fr)',
      align: 'right',
      render: (r) =>
        r.wallet_delta ? (
          <MoneyText
            paisa={r.wallet_delta}
            className={r.wallet_delta > 0 ? 'text-success' : 'text-danger'}
          />
        ) : (
          dash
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
        title={t('nav.mfsList')}
        actions={
          <Button onClick={() => navigate('/mfs/new')}>
            <Plus className="size-5" aria-hidden />
            {t('nav.mfsNew')}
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
      <section className="mb-4 grid grid-cols-5 gap-4">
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
          placeholder={t('mfs.searchPlaceholder')}
          className="w-96"
        />
        <Select
          aria-label={t('mfs.type')}
          value={type}
          onChange={(e) => setType(e.target.value as '' | MfsTxnType)}
          wrapperClassName="w-52"
        >
          <option value="">{t('mfs.allTypes')}</option>
          {TYPES.map((v) => (
            <option key={v} value={v}>
              {t(`mfs.txn.${v}`)}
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
            aria-pressed={provider === ''}
            onClick={() => setProvider('')}
            className={chip(provider === '')}
          >
            {t('products.filterAll')}
          </button>
          {providersInUse.map((p) => (
            <button
              key={p}
              type="button"
              aria-pressed={provider === p}
              onClick={() => setProvider(p)}
              className={chip(provider === p)}
            >
              {t(`mfs.provider.${p}`)}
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
            icon={Smartphone}
            title={t(search || provider || type ? 'common.nothingFound' : 'mfs.empty')}
            help={search || provider || type ? undefined : t('mfs.emptyHelp')}
          />
        }
      />
      <DeleteDialog
        open={!!voiding}
        onOpenChange={(open) => !open && setVoiding(null)}
        title={t('mfs.voidTitle')}
        description={t('mfs.voidBody')}
        confirmLabel={t('mfs.void')}
        onConfirm={() => {
          if (voiding) void save(() => voidMfsTxn(ctx, voiding.id), 'mfs.voidDone');
          setVoiding(null);
        }}
      />
    </div>
  );
}
