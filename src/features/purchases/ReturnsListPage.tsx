import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { PackageX, Plus } from 'lucide-react';
import { type ReactNode, useDeferredValue, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { useApp } from '@/app/appContext';
import { useSettings } from '@/app/settingsContext';
import { EmptyState } from '@/components/EmptyState';
import { PageHeader } from '@/components/PageHeader';
import { SearchBox } from '@/components/SearchBox';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DateText, MoneyText, QtyText } from '@/components/values';
import { type Column, VirtualTable } from '@/components/VirtualTable';
import {
  type CompanyReturnRow,
  listCompanyReturns,
  type ReturnReason,
} from '@/db/repos/purchasesRepo';
import { addDays, dhakaDateOf, formatMonthYear, todayDhaka } from '@/domain/dates';
import { withDigits } from '@/domain/digits';
import { cn } from '@/lib/cn';
import { ManualReturnDialog } from './ManualReturnDialog';

type Period = 'today' | 'week' | 'month' | 'year' | 'all';
const PERIODS: [Period, string][] = [
  ['today', 'sales.rangeToday'],
  ['week', 'sales.rangeWeek'],
  ['month', 'reports.thisMonth'],
  ['year', 'reports.thisYear'],
  ['all', 'sales.rangeAll'],
];
const KINDS: ['' | 'medicine' | 'variety', string][] = [
  ['', 'products.filterAll'],
  ['medicine', 'nav.medicine'],
  ['variety', 'nav.variety'],
];
const REASON_TONE: Record<ReturnReason, 'danger' | 'warning' | 'accent' | 'neutral'> = {
  expired: 'danger',
  damaged: 'warning',
  short_cash: 'accent',
  other: 'neutral',
};
const chip = (on: boolean) =>
  cn(
    'h-10 rounded-full border px-4 transition-colors',
    on
      ? 'border-primary bg-primary font-medium text-primary-fg'
      : 'border-line-strong bg-surface text-muted hover:bg-raised hover:text-ink',
  );

/** "ফেরত লিস্ট": everything sent back to companies, medicine and variety. */
export function ReturnsListPage() {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { settings } = useSettings();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState<'' | 'medicine' | 'variety'>('');
  const [period, setPeriod] = useState<Period>('year');
  const [adding, setAdding] = useState(false);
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
    queryKey: ['company-returns', from, kind, term],
    queryFn: () => listCompanyReturns(ctx.db, { from, kind: kind || undefined, search: term }),
    placeholderData: keepPreviousData,
  });
  const total = rows.reduce((s, r) => s + r.value, 0);
  const expired = rows.filter((r) => r.reason === 'expired').reduce((s, r) => s + r.value, 0);
  const dash = <span className="text-subtle">—</span>;

  const stats: [string, ReactNode][] = [
    [t('returns.value'), <MoneyText key="v" paisa={total} className="text-2xl font-semibold" />],
    [
      t('returns.count'),
      <span key="c" className="text-2xl font-semibold">
        {withDigits(String(rows.length), settings.digits)}
      </span>,
    ],
    [
      t('returns.expiredValue'),
      <MoneyText
        key="e"
        paisa={expired}
        className={cn('text-2xl font-semibold', expired > 0 && 'text-danger')}
      />,
    ],
  ];

  const columns: Column<CompanyReturnRow>[] = [
    {
      key: 'date',
      header: t('common.date'),
      width: 'minmax(8rem, 1fr)',
      render: (r) => <DateText date={dhakaDateOf(r.moved_at)} />,
    },
    {
      key: 'product',
      header: t('term.products'),
      width: 'minmax(12rem, 2fr)',
      render: (r) => (
        <div>
          <span className="font-medium">{r.name}</span>
          {r.strength && <span className="ml-2 text-muted">{r.strength}</span>}
          <p className="text-sm text-muted">{t(`term.${r.kind}`)}</p>
        </div>
      ),
    },
    {
      key: 'batch',
      header: `${t('term.batch')} / ${t('term.expiry')}`,
      width: 'minmax(8rem, 1.2fr)',
      render: (r) => (
        <span className="text-muted">
          {r.batch_no ?? '—'}
          {r.expiry_date && ` · ${formatMonthYear(r.expiry_date, settings.digits)}`}
        </span>
      ),
    },
    {
      key: 'company',
      header: t('term.company'),
      width: 'minmax(8rem, 1.3fr)',
      render: (r) => (
        <div>
          {r.company_name ?? dash}
          {r.supplier_invoice_no && (
            <p className="text-sm text-muted">
              {t('returns.fromMemo')} {r.supplier_invoice_no}
            </p>
          )}
        </div>
      ),
    },
    {
      key: 'reason',
      header: t('returns.reason'),
      width: 'minmax(7rem, 1fr)',
      render: (r) => (
        <div>
          {r.reason ? (
            <Badge tone={REASON_TONE[r.reason]}>{t(`returns.reasons.${r.reason}`)}</Badge>
          ) : (
            !r.note && <span className="text-subtle">{t('returns.noReason')}</span>
          )}
          {r.note && <p className="text-sm text-muted">{r.note}</p>}
        </div>
      ),
    },
    {
      key: 'qty',
      header: t('stock.qty'),
      width: 'minmax(7rem, 1fr)',
      align: 'right',
      render: (r) => (
        <QtyText
          qty={r.qty}
          unitsPerPack={r.units_per_pack}
          baseUnit={r.base_unit}
          packUnit={r.pack_unit}
        />
      ),
    },
    {
      key: 'value',
      header: t('returns.value'),
      width: 'minmax(6rem, 1fr)',
      align: 'right',
      render: (r) => <MoneyText paisa={r.value} className="font-medium" />,
    },
  ];

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title={t('returns.title')}
        actions={
          <Button onClick={() => setAdding(true)}>
            <Plus className="size-5" aria-hidden />
            {t('returns.new')}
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
      <section className="mb-4 grid grid-cols-3 gap-4">
        {stats.map(([label, value]) => (
          <div
            key={label}
            className="rounded-xl border border-line bg-surface px-5 py-4 shadow-card"
          >
            <p className="text-sm text-muted">{label}</p>
            <div className="mt-1">{value}</div>
          </div>
        ))}
      </section>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <SearchBox
          value={search}
          onChange={setSearch}
          placeholder={t('returns.searchPlaceholder')}
          className="w-96"
        />
        {/* Filter tabs sit on the right; search stays on the left. */}
        <div role="group" className="ml-auto flex flex-wrap justify-end gap-2">
          {KINDS.map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={kind === value}
              onClick={() => setKind(value)}
              className={chip(kind === value)}
            >
              {t(label)}
            </button>
          ))}
        </div>
      </div>
      <VirtualTable
        rows={rows}
        columns={columns}
        getKey={(r) => r.id}
        // A return made from a memo opens that memo; one made from stock opens the product.
        onRowClick={(r) =>
          navigate(r.purchase_id ? `/purchases/${r.purchase_id}` : `/${r.kind}/${r.product_id}`)
        }
        empty={
          <EmptyState
            icon={PackageX}
            title={t(search || kind ? 'common.nothingFound' : 'returns.empty')}
            help={search || kind ? undefined : t('returns.emptyHelp')}
          />
        }
      />
      <ManualReturnDialog open={adding} onOpenChange={setAdding} />
    </div>
  );
}
