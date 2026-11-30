import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ClipboardCheck, Package, Plus } from 'lucide-react';
import { useDeferredValue, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useApp } from '@/app/appContext';
import { useSettings } from '@/app/settingsContext';
import { EmptyState } from '@/components/EmptyState';
import { PageHeader } from '@/components/PageHeader';
import { SearchBox } from '@/components/SearchBox';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/select';
import { MoneyText, QtyText } from '@/components/values';
import { type Column, VirtualTable } from '@/components/VirtualTable';
import { listCompanies } from '@/db/repos/companiesRepo';
import {
  listCategories,
  listProducts,
  type ProductFilter,
  type ProductListRow,
} from '@/db/repos/productsRepo';
import type { ProductKind } from '@/db/schema';
import { todayDhaka } from '@/domain/dates';
import { withDigits } from '@/domain/digits';
import { cn } from '@/lib/cn';
import { ExpiryBadge } from './ExpiryBadge';
import { ProductFormDialog } from './ProductForm';
import { PrintListQrButton, ProductQrPopover } from './ProductQr';

const STOCK_FILTERS: [ProductFilter, string][] = [
  ['all', 'products.filterAll'],
  ['low', 'term.stockLow'],
  ['out', 'term.stockOut'],
];
const EXPIRY_FILTERS: [ProductFilter, string][] = [
  ['expiring', 'products.filterExpiring'],
  ['expired', 'term.expired'],
];
const INACTIVE_FILTER: [ProductFilter, string] = ['inactive', 'common.inactive'];
const ALL_FILTERS: ProductFilter[] = ['all', 'low', 'out', 'expiring', 'expired', 'inactive'];

const chipClass = (selected: boolean) =>
  cn(
    'h-10 rounded-full border px-4 transition-colors',
    selected
      ? 'border-primary bg-primary font-medium text-primary-fg'
      : 'border-line-strong bg-surface text-muted hover:bg-raised hover:text-ink',
  );

export function ProductsPage({ kind }: { kind: ProductKind }) {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { settings } = useSettings();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [params] = useSearchParams();
  // The dashboard links here with ?filter=expired, ?filter=low and so on.
  const linked = params.get('filter') as ProductFilter | null;
  const [filter, setFilter] = useState<ProductFilter>(
    linked && ALL_FILTERS.includes(linked) ? linked : 'all',
  );
  const [companyId, setCompanyId] = useState('');
  const [category, setCategory] = useState('');
  const [adding, setAdding] = useState(false);
  const term = useDeferredValue(search);
  const today = todayDhaka();
  const medicine = kind === 'medicine';

  const { data: rows = [] } = useQuery({
    queryKey: ['products', kind, term, filter, companyId, category, today],
    queryFn: () => listProducts(ctx.db, { kind, today, search: term, filter, companyId, category }),
    placeholderData: keepPreviousData,
  });
  const { data: companies = [] } = useQuery({
    queryKey: ['companies', '', false],
    queryFn: () => listCompanies(ctx.db),
  });
  const { data: categories = [] } = useQuery({
    queryKey: ['product-categories'],
    queryFn: () => listCategories(ctx.db),
    enabled: !medicine,
  });

  // Most variety goods have no expiry, so that column only appears when a listed product has one.
  const showExpiry = medicine || rows.some((p) => p.nearest_expiry || p.track_expiry);
  const filters = [
    ...STOCK_FILTERS,
    ...(showExpiry || filter === 'expiring' || filter === 'expired' ? EXPIRY_FILTERS : []),
    INACTIVE_FILTER,
  ];
  const digits = (s: string) => withDigits(s, settings.digits);
  const dash = <span className="text-subtle">—</span>;

  const columns: (Column<ProductListRow> | false)[] = [
    {
      key: 'name',
      header: t('products.name'),
      width: 'minmax(14rem, 2.4fr)',
      render: (p) => (
        <div>
          <span className="font-medium">{p.name}</span>
          {medicine && p.strength && <span className="ml-2 text-muted">{p.strength}</span>}
          {!!p.rx_required && (
            <Badge tone="accent" className="ml-2">
              {t('products.rx')}
            </Badge>
          )}
          {p.name_bn && <p className="text-sm text-muted">{p.name_bn}</p>}
        </div>
      ),
    },
    medicine
      ? {
          key: 'generic',
          header: t('term.genericName'),
          width: 'minmax(10rem, 1.6fr)',
          render: (p) => (
            <div>
              {p.generic_name ?? dash}
              {p.dosage_form && (
                <p className="text-sm text-muted">
                  {t(`forms.${p.dosage_form}`, { defaultValue: p.dosage_form })}
                </p>
              )}
            </div>
          ),
        }
      : {
          key: 'category',
          header: t('products.category'),
          width: 'minmax(7rem, 1fr)',
          render: (p) => (p.category ? <Badge>{p.category}</Badge> : dash),
        },
    medicine && {
      key: 'useFor',
      header: t('products.useFor'),
      width: 'minmax(9rem, 1.4fr)',
      render: (p) => p.indication ?? dash,
    },
    {
      key: 'company',
      header: t('term.company'),
      width: 'minmax(8rem, 1.3fr)',
      render: (p) => p.company_name ?? dash,
    },
    {
      key: 'rack',
      header: t('term.rack'),
      width: 'minmax(5rem, 0.8fr)',
      render: (p) => (p.rack ? digits(p.rack) : dash),
    },
    showExpiry && {
      key: 'expiry',
      header: t('term.expiry'),
      width: 'minmax(7rem, 1fr)',
      render: (p) => <ExpiryBadge date={p.nearest_expiry} today={today} />,
    },
    {
      key: 'stock',
      header: t('term.stock'),
      width: 'minmax(11rem, 1.4fr)',
      align: 'right',
      render: (p) => {
        const out = p.stock_qty <= 0;
        const low = !out && p.reorder_level > 0 && p.stock_qty <= p.reorder_level;
        return (
          <span className="inline-flex flex-wrap items-center justify-end gap-x-2">
            {out && <Badge tone="danger">{t('term.stockOut')}</Badge>}
            {low && <Badge tone="warning">{t('term.stockLow')}</Badge>}
            {!out && (
              <QtyText
                qty={p.stock_qty}
                unitsPerPack={p.units_per_pack}
                baseUnit={p.base_unit}
                packUnit={p.pack_unit}
                className="font-medium"
              />
            )}
          </span>
        );
      },
    },
    {
      key: 'cost',
      header: t('term.purchasePrice'),
      width: 'minmax(6rem, 0.8fr)',
      align: 'right',
      render: (p) =>
        p.purchase_price_per_pack != null ? (
          <MoneyText paisa={p.purchase_price_per_pack} className="text-muted" />
        ) : (
          dash
        ),
    },
    {
      key: 'mrp',
      header: t('term.mrp'),
      width: 'minmax(6rem, 0.8fr)',
      align: 'right',
      render: (p) => <MoneyText paisa={p.mrp_per_pack} className="font-medium" />,
    },
    {
      key: 'qr',
      header: t('productQr.column'),
      width: '4rem',
      align: 'right',
      render: (p) => <ProductQrPopover product={p} />,
    },
  ];

  const filtered = !!search || filter !== 'all' || !!companyId || !!category;
  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title={t(`nav.${kind}`)}
        actions={
          <>
            <PrintListQrButton products={rows} />
            <Button variant="outline" onClick={() => navigate(`/stock-count?kind=${kind}`)}>
              <ClipboardCheck className="size-5" aria-hidden />
              {t('term.stockCount')}
            </Button>
            <Button onClick={() => setAdding(true)}>
              <Plus className="size-5" aria-hidden />
              {t(medicine ? 'products.newMedicine' : 'products.newVariety')}
            </Button>
          </>
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <SearchBox
          value={search}
          onChange={setSearch}
          placeholder={t(medicine ? 'products.searchMedicine' : 'products.searchVariety')}
          className="w-80"
          autoFocus
        />
        {!medicine && (
          <Select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            aria-label={t('products.category')}
          >
            <option value="">{t('products.allCategories')}</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
        )}
        <Select
          value={companyId}
          onChange={(e) => setCompanyId(e.target.value)}
          aria-label={t('term.company')}
        >
          <option value="">{t('products.allCompanies')}</option>
          {companies.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
        <span className="text-muted">
          {t('products.count', { count: digits(String(rows.length)) })}
        </span>
        {/* Filter tabs sit on the right; search and dropdowns stay on the left. */}
        <div role="group" className="ml-auto flex flex-wrap justify-end gap-2">
          {filters.map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={filter === value}
              onClick={() => setFilter(value)}
              className={chipClass(filter === value)}
            >
              {t(label)}
            </button>
          ))}
        </div>
      </div>
      <VirtualTable
        rows={rows}
        columns={columns.filter((c): c is Column<ProductListRow> => !!c)}
        getKey={(p) => p.id}
        onRowClick={(p) => navigate(`/${kind}/${p.id}`)}
        empty={
          <EmptyState
            icon={Package}
            title={t(filtered ? 'common.nothingFound' : 'products.empty')}
            help={filtered ? undefined : t('products.emptyHelp')}
          />
        }
      />
      <ProductFormDialog
        open={adding}
        onOpenChange={setAdding}
        kind={kind}
        onSaved={(id) => navigate(`/${kind}/${id}`)}
      />
    </div>
  );
}
