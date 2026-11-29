import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Plus, ReceiptText } from 'lucide-react';
import { useDeferredValue, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { useApp } from '@/app/appContext';
import { useSettings } from '@/app/settingsContext';
import { EmptyState } from '@/components/EmptyState';
import { PageHeader } from '@/components/PageHeader';
import { SearchBox } from '@/components/SearchBox';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DateText, MoneyText } from '@/components/values';
import { type Column, VirtualTable } from '@/components/VirtualTable';
import { listSales, SALE_LIST_LIMIT, type SaleListRow, salesSummary } from '@/db/repos/salesRepo';
import { addDays, dhakaDateOf, todayDhaka } from '@/domain/dates';
import { withDigits } from '@/domain/digits';
import { cn } from '@/lib/cn';

type Range = 'today' | 'week' | 'month' | 'all';
const RANGES: [Range, string][] = [
  ['today', 'sales.rangeToday'],
  ['week', 'sales.rangeWeek'],
  ['month', 'sales.rangeMonth'],
  ['all', 'sales.rangeAll'],
];

export function SalesListPage() {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { settings } = useSettings();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [range, setRange] = useState<Range>('today');
  const term = useDeferredValue(search);
  const today = todayDhaka();
  const from =
    range === 'today'
      ? today
      : range === 'week'
        ? addDays(today, -6)
        : range === 'month'
          ? addDays(today, -29)
          : undefined;

  const { data: rows = [] } = useQuery({
    queryKey: ['sales', range, term, today],
    queryFn: () => listSales(ctx.db, { from, search: term }),
    placeholderData: keepPreviousData,
  });
  // Totals come from the database, not from the rows on screen (the list shows the newest 1000).
  const { data: summary = { count: 0, total: 0, due: 0 } } = useQuery({
    queryKey: ['sales', 'summary', range, term, today],
    queryFn: () => salesSummary(ctx.db, { from, search: term }),
    placeholderData: keepPreviousData,
  });
  const digits = (s: string) => withDigits(s, settings.digits);
  const dash = <span className="text-subtle">—</span>;

  const columns: Column<SaleListRow>[] = [
    {
      key: 'invoice',
      header: t('term.memo'),
      width: 'minmax(7rem, 1fr)',
      render: (s) => (
        <span className={cn('font-medium tabular-nums', s.status === 'void' && 'line-through')}>
          {digits(s.invoice_no)}
        </span>
      ),
    },
    {
      key: 'date',
      header: t('common.date'),
      width: 'minmax(10rem, 1.3fr)',
      render: (s) => (
        <span>
          <DateText date={dhakaDateOf(s.sold_at)} />
          <span className="ml-2 text-sm text-muted">{digits(s.sold_at.slice(11, 16))}</span>
        </span>
      ),
    },
    {
      key: 'customer',
      header: t('term.customer'),
      width: 'minmax(10rem, 1.8fr)',
      render: (s) => s.customer_name ?? <span className="text-muted">{t('term.walkIn')}</span>,
    },
    {
      key: 'method',
      header: t('term.payment'),
      width: 'minmax(5rem, 0.8fr)',
      render: (s) => t(`payMethod.${s.payment_method}`),
    },
    {
      key: 'status',
      header: t('sales.status'),
      width: 'minmax(5rem, 0.8fr)',
      render: (s) =>
        s.status === 'void' ? <Badge tone="danger">{t('sales.statusVoid')}</Badge> : dash,
    },
    {
      key: 'total',
      header: t('term.total'),
      width: 'minmax(6rem, 1fr)',
      align: 'right',
      render: (s) => <MoneyText paisa={s.total} className="font-medium" />,
    },
    {
      key: 'paid',
      header: t('term.paid'),
      width: 'minmax(6rem, 1fr)',
      align: 'right',
      render: (s) => <MoneyText paisa={s.paid} className="text-muted" />,
    },
    {
      key: 'due',
      header: t('term.due'),
      width: 'minmax(6rem, 1fr)',
      align: 'right',
      render: (s) =>
        s.due > 0 ? <MoneyText paisa={s.due} className="font-medium text-danger" /> : dash,
    },
  ];

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title={t('nav.salesList')}
        actions={
          <Button onClick={() => navigate('/sales/new')}>
            <Plus className="size-5" aria-hidden />
            {t('term.newSale')}
          </Button>
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-4">
        <SearchBox
          value={search}
          onChange={setSearch}
          placeholder={t('sales.searchPlaceholder')}
          className="w-80"
          autoFocus
        />
        <span className="text-muted">
          {t('sales.count', { count: digits(String(summary.count)) })} · {t('term.total')}{' '}
          <MoneyText paisa={summary.total} className="font-semibold text-ink" /> · {t('term.due')}{' '}
          <MoneyText paisa={summary.due} className="font-semibold text-danger" />
          {rows.length >= SALE_LIST_LIMIT &&
            ` · ${t('sales.capped', { count: digits(String(SALE_LIST_LIMIT)) })}`}
        </span>
        <div role="group" className="ml-auto flex flex-wrap justify-end gap-2">
          {RANGES.map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={range === value}
              onClick={() => setRange(value)}
              className={cn(
                'h-10 rounded-full border px-4 transition-colors',
                range === value
                  ? 'border-primary bg-primary font-medium text-primary-fg'
                  : 'border-line-strong bg-surface text-muted hover:bg-raised hover:text-ink',
              )}
            >
              {t(label)}
            </button>
          ))}
        </div>
      </div>
      <VirtualTable
        rows={rows}
        columns={columns}
        getKey={(s) => s.id}
        onRowClick={(s) => navigate(`/sales/${s.id}`)}
        empty={
          <EmptyState
            icon={ReceiptText}
            title={t(search ? 'common.nothingFound' : 'sales.empty')}
            help={search ? undefined : t('sales.emptyHelp')}
          />
        }
      />
    </div>
  );
}
