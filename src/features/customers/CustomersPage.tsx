import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Plus, Star, Users } from 'lucide-react';
import { useDeferredValue, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { useApp } from '@/app/appContext';
import { useSettings } from '@/app/settingsContext';
import { useSave } from '@/app/useSave';
import { EmptyState } from '@/components/EmptyState';
import { PageHeader } from '@/components/PageHeader';
import { SearchBox } from '@/components/SearchBox';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { MoneyText } from '@/components/values';
import { type Column, VirtualTable } from '@/components/VirtualTable';
import {
  type CustomerListRow,
  type CustomerView,
  type DueFilter,
  listCustomers,
  setCustomerVip,
  totalDue,
} from '@/db/repos/customersRepo';
import { withDigits } from '@/domain/digits';
import { cn } from '@/lib/cn';
import { CustomerFormDialog } from './CustomerForm';
import { PhoneNumber } from '@/components/PhoneQr';

const DUE_FILTERS: [DueFilter, string][] = [
  ['all', 'customers.filterAll'],
  ['has', 'customers.filterHasDue'],
  ['none', 'customers.filterNoDue'],
];

const TITLE: Record<CustomerView, string> = {
  all: 'nav.customersAll',
  dues: 'customers.duesTitle',
  vip: 'customers.vipTitle',
};
const EMPTY: Record<CustomerView, [title: string, help: string]> = {
  all: ['customers.empty', 'customers.emptyHelp'],
  dues: ['customers.emptyDues', 'customers.emptyDuesHelp'],
  vip: ['customers.emptyVip', 'customers.emptyVipHelp'],
};

export function CustomersPage({ view }: { view: CustomerView }) {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { settings } = useSettings();
  const { save } = useSave();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [dueFilter, setDueFilter] = useState<DueFilter>('all');
  const [form, setForm] = useState<{ open: boolean; customer?: CustomerListRow }>({ open: false });
  const term = useDeferredValue(search);

  const { data: rows = [] } = useQuery({
    queryKey: ['customers', view, term, dueFilter],
    queryFn: () => listCustomers(ctx.db, { view, search: term, due: dueFilter }),
    placeholderData: keepPreviousData,
  });
  const { data: due = 0 } = useQuery({
    queryKey: ['customers', 'totalDue'],
    queryFn: () => totalDue(ctx.db),
    enabled: view === 'dues',
  });

  const digits = (s: string) => withDigits(s, settings.digits);
  const columns: Column<CustomerListRow>[] = [
    {
      key: 'name',
      header: t('customers.name'),
      width: '2.2fr',
      render: (c) => (
        <div>
          <span className="font-medium">{c.name}</span>
          {!!c.is_vip && (
            <Badge tone="accent" className="ml-2">
              <Star className="size-3.5 fill-current" aria-hidden />
              {t('term.vip')}
            </Badge>
          )}
          {c.father_or_ref && <p className="text-sm text-muted">{c.father_or_ref}</p>}
        </div>
      ),
    },
    {
      key: 'phone',
      header: t('customers.phone'),
      width: '1.2fr',
      render: (c) => (c.phone ? <PhoneNumber phone={c.phone} name={c.name} /> : '—'),
    },
    {
      key: 'village',
      header: t('customers.village'),
      width: '1.2fr',
      render: (c) => c.village ?? '—',
    },
    {
      key: 'limit',
      header: t('term.creditLimit'),
      width: '1fr',
      align: 'right',
      render: (c) =>
        c.credit_limit != null ? (
          <MoneyText
            paisa={c.credit_limit}
            className={c.balance > c.credit_limit ? 'text-danger' : 'text-muted'}
          />
        ) : (
          <span className="text-subtle">—</span>
        ),
    },
    {
      key: 'balance',
      header: t('term.due'),
      width: '1.2fr',
      align: 'right',
      render: (c) =>
        c.balance > 0 ? (
          <MoneyText paisa={c.balance} className="font-semibold text-danger" />
        ) : c.balance < 0 ? (
          <span className="text-success">
            {t('term.advance')} <MoneyText paisa={-c.balance} />
          </span>
        ) : (
          <span className="text-subtle">—</span>
        ),
    },
    {
      key: 'vip',
      header: t('term.vip'),
      width: '4rem',
      align: 'right',
      render: (c) => {
        const label = t(c.is_vip ? 'customers.unmarkVip' : 'customers.markVip');
        return (
          <button
            type="button"
            aria-pressed={!!c.is_vip}
            aria-label={label}
            title={label}
            onClick={(e) => {
              e.stopPropagation();
              void save(
                () => setCustomerVip(ctx, c.id, !c.is_vip),
                c.is_vip ? 'customers.vipRemoved' : 'customers.vipAdded',
              );
            }}
            className="inline-flex size-9 items-center justify-center rounded-lg hover:bg-selected"
          >
            <Star
              className={cn('size-5', c.is_vip ? 'fill-accent text-accent' : 'text-subtle')}
              aria-hidden
            />
          </button>
        );
      },
    },
  ];

  const [emptyTitle, emptyHelp] = EMPTY[view];
  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title={t(TITLE[view])}
        actions={
          <Button onClick={() => setForm({ open: true })}>
            <Plus className="size-5" aria-hidden />
            {t('customers.new')}
          </Button>
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-4">
        <SearchBox
          value={search}
          onChange={setSearch}
          placeholder={t('customers.searchPlaceholder')}
          className="w-96"
          autoFocus
        />
        <span className="text-muted">
          {t('customers.count', { count: digits(String(rows.length)) })}
        </span>
        {view === 'dues' && (
          <span className="ml-auto rounded-lg border border-line bg-surface px-4 py-1.5">
            <span className="mr-3 text-muted">{t('customers.totalDue')}</span>
            <MoneyText paisa={due} className="text-lg font-semibold text-danger" />
          </span>
        )}
        {/* Filter tabs sit on the right; search stays on the left. */}
        {view !== 'dues' && (
          <div
            role="group"
            aria-label={t('term.due')}
            className="ml-auto flex flex-wrap justify-end gap-2"
          >
            {DUE_FILTERS.map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={dueFilter === value}
                onClick={() => setDueFilter(value)}
                className={cn(
                  'h-10 rounded-full border px-4 transition-colors',
                  dueFilter === value
                    ? 'border-primary bg-primary font-medium text-primary-fg'
                    : 'border-line-strong bg-surface text-muted hover:bg-raised hover:text-ink',
                )}
              >
                {t(label)}
              </button>
            ))}
          </div>
        )}
      </div>
      <VirtualTable
        rows={rows}
        columns={columns}
        getKey={(c) => c.id}
        onRowClick={(customer) => navigate(`/customers/${customer.id}`)}
        empty={
          <EmptyState
            icon={Users}
            title={t(search || dueFilter !== 'all' ? 'common.nothingFound' : emptyTitle)}
            help={search || dueFilter !== 'all' ? undefined : t(emptyHelp)}
          />
        }
      />
      <CustomerFormDialog
        open={form.open}
        onOpenChange={(open) => setForm((f) => ({ ...f, open }))}
        customer={form.customer}
        defaultVip={view === 'vip'}
      />
    </div>
  );
}
