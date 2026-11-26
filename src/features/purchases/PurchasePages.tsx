import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Ban, HandCoins, Plus, Truck, Undo2 } from 'lucide-react';
import { type ReactNode, useDeferredValue, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useApp } from '@/app/appContext';
import { useSettings } from '@/app/settingsContext';
import { useSave } from '@/app/useSave';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { EmptyState } from '@/components/EmptyState';
import { PageHeader } from '@/components/PageHeader';
import { SearchBox } from '@/components/SearchBox';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DateText, MoneyText, QtyText } from '@/components/values';
import { type Column, VirtualTable } from '@/components/VirtualTable';
import type { CompanyGroup } from '@/db/repos/companiesRepo';
import { SelectField } from '@/components/ui/field';
import {
  getPurchase,
  listPurchases,
  purchaseSummary,
  type PurchaseItemDetail,
  type PurchaseListRow,
  type PurchaseRefundMode,
  purchaseReturnValue,
  RETURN_REASONS,
  type ReturnReason,
  returnPurchaseItems,
  splitPurchaseRefund,
  voidPurchase,
} from '@/db/repos/purchasesRepo';
import { getCompany } from '@/db/repos/companiesRepo';
import { parseIntLoose } from '@/domain/digits';
import { FormActions, FormDialog } from '@/components/ui/dialog';
import { addDays, dhakaDateOf, formatMonthYear, todayDhaka } from '@/domain/dates';
import { withDigits } from '@/domain/digits';
import { cn } from '@/lib/cn';
import { PayCompanyDialog } from '../companies/CompanyTabs';

const dash = <span className="text-subtle">—</span>;

type Period = 'today' | 'week' | 'month' | 'year' | 'all';
const PERIODS: [Period, string][] = [
  ['today', 'sales.rangeToday'],
  ['week', 'sales.rangeWeek'],
  ['month', 'reports.thisMonth'],
  ['year', 'reports.thisYear'],
  ['all', 'sales.rangeAll'],
];

const GROUPS: ['' | CompanyGroup, string][] = [
  ['', 'products.filterAll'],
  ['medicine', 'nav.medicine'],
  ['variety', 'nav.variety'],
];

/** Columns shared by the purchases list and the company's "কেনা" tab. */
export function usePurchaseColumns(withCompany: boolean): Column<PurchaseListRow>[] {
  const { t } = useTranslation();
  const columns: (Column<PurchaseListRow> | false)[] = [
    {
      key: 'date',
      header: t('common.date'),
      width: 'minmax(9rem, 1.2fr)',
      render: (p) => (
        <span className={cn(p.status === 'void' && 'line-through')}>
          <DateText date={dhakaDateOf(p.purchased_at)} />
        </span>
      ),
    },
    withCompany && {
      key: 'company',
      header: t('term.company'),
      width: 'minmax(9rem, 1.6fr)',
      render: (p) => <span className="font-medium">{p.company_name}</span>,
    },
    {
      key: 'memo',
      header: t('purchases.memoNo'),
      width: 'minmax(6rem, 1fr)',
      render: (p) => p.supplier_invoice_no ?? dash,
    },
    {
      key: 'sr',
      header: t('term.sr'),
      width: 'minmax(7rem, 1.2fr)',
      render: (p) => p.sr_name ?? dash,
    },
    {
      key: 'status',
      header: t('sales.status'),
      width: 'minmax(5rem, 0.7fr)',
      render: (p) =>
        p.status === 'void' ? <Badge tone="danger">{t('sales.statusVoid')}</Badge> : dash,
    },
    {
      key: 'total',
      header: t('term.total'),
      width: 'minmax(6rem, 1fr)',
      align: 'right',
      render: (p) => <MoneyText paisa={p.total} className="font-medium" />,
    },
    {
      key: 'paid',
      header: t('term.paid'),
      width: 'minmax(6rem, 1fr)',
      align: 'right',
      render: (p) => <MoneyText paisa={p.paid} className="text-muted" />,
    },
    {
      key: 'due',
      header: t('term.due'),
      width: 'minmax(6rem, 1fr)',
      align: 'right',
      render: (p) =>
        p.due > 0 ? <MoneyText paisa={p.due} className="font-medium text-danger" /> : dash,
    },
  ];
  return columns.filter((c): c is Column<PurchaseListRow> => !!c);
}

export function PurchasesListPage() {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { settings } = useSettings();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [group, setGroup] = useState<'' | CompanyGroup>('');
  const [period, setPeriod] = useState<Period>('month');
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
  const term = useDeferredValue(search);
  const columns = usePurchaseColumns(true);
  const { data: rows = [] } = useQuery({
    queryKey: ['purchases', term, group, from],
    queryFn: () => listPurchases(ctx.db, { search: term, group: group || undefined, from }),
    placeholderData: keepPreviousData,
  });
  // The buying cost of the chosen period (not narrowed by the search box).
  const { data: summary } = useQuery({
    queryKey: ['purchases', 'summary', group, from],
    queryFn: () => purchaseSummary(ctx.db, { group: group || undefined, from }),
  });
  const chip = (on: boolean) =>
    cn(
      'h-10 rounded-full border px-4 transition-colors',
      on
        ? 'border-primary bg-primary font-medium text-primary-fg'
        : 'border-line-strong bg-surface text-muted hover:bg-raised hover:text-ink',
    );
  const stats: [string, ReactNode, ReactNode?][] = [
    [
      t('purchases.totalBought'),
      <MoneyText key="t" paisa={summary?.net ?? 0} className="text-2xl font-semibold" />,
      summary && summary.returned > 0 ? (
        <>
          {t('sales.returnedValue')} <MoneyText paisa={summary.returned} />
        </>
      ) : null,
    ],
    [
      t('purchases.count'),
      <span key="c" className="text-2xl font-semibold">
        {withDigits(String(summary?.count ?? 0), settings.digits)}
      </span>,
    ],
    [
      t('purchases.paidThen'),
      <MoneyText key="p" paisa={summary?.paid ?? 0} className="text-2xl font-semibold" />,
    ],
    [
      t('purchases.dueThen'),
      <MoneyText
        key="d"
        paisa={summary?.due ?? 0}
        className={cn('text-2xl font-semibold', (summary?.due ?? 0) > 0 && 'text-danger')}
      />,
    ],
  ];

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title={t('nav.purchasesList')}
        actions={
          <Button onClick={() => navigate('/purchases/new')}>
            <Plus className="size-5" aria-hidden />
            {t('nav.purchasesNew')}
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
        {stats.map(([label, value, note]) => (
          <div
            key={label}
            className="rounded-xl border border-line bg-surface px-5 py-4 shadow-card"
          >
            <p className="text-sm text-muted">{label}</p>
            <div className="mt-1">{value}</div>
            {note && <p className="text-sm text-muted">{note}</p>}
          </div>
        ))}
      </section>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <SearchBox
          value={search}
          onChange={setSearch}
          placeholder={t('purchases.listSearch')}
          className="w-96"
          autoFocus
        />
        {/* Filter tabs sit on the right; search stays on the left. */}
        <div role="group" className="ml-auto flex flex-wrap justify-end gap-2">
          {GROUPS.map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={group === value}
              onClick={() => setGroup(value)}
              className={cn(
                'h-10 rounded-full border px-4 transition-colors',
                group === value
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
        getKey={(p) => p.id}
        onRowClick={(p) => navigate(`/purchases/${p.id}`)}
        empty={
          <EmptyState
            icon={Truck}
            title={t(search || group ? 'common.nothingFound' : 'purchases.empty')}
            help={search || group ? undefined : t('purchases.emptyHelp')}
          />
        }
      />
    </div>
  );
}

const th = 'px-4 py-2 text-left text-sm font-medium text-muted first:pl-6 last:pr-6';
const td = 'px-4 py-2.5 first:pl-6 last:pr-6';

function ReturnDialog({
  purchase,
  items,
  onClose,
}: {
  purchase: PurchaseListRow;
  items: PurchaseItemDetail[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { save, saving } = useSave();
  // Default: anything beyond what the shop owes stays as money the company owes the shop.
  const [refund, setRefund] = useState<PurchaseRefundMode>('payable');
  const [qty, setQty] = useState<Record<string, string>>({});
  const [reason, setReason] = useState<ReturnReason>('short_cash');
  // What the shop owes the company right now decides how the money is settled.
  const { data: company } = useQuery({
    queryKey: ['company', purchase.company_id],
    queryFn: () => getCompany(ctx.db, purchase.company_id),
  });

  const lines = items.map((item) => {
    const text = qty[item.id] ?? '';
    const n = text.trim() ? parseIntLoose(text) : 0;
    // Only what is still on the shelf, and no more than was bought, can go back.
    const left = Math.max(0, Math.min(item.qty - item.returned_qty, item.batch_qty));
    return { item, left, n, bad: n === null || n > left };
  });
  const anyBad = lines.some((l) => l.bad);
  const nothing = lines.every((l) => !l.n);
  const value = anyBad
    ? 0
    : lines.reduce((s, l) => s + purchaseReturnValue(purchase, l.item, l.n ?? 0), 0);
  const owed = Math.max(company?.balance ?? 0, 0);
  // How much of this return is more than the shop still owes the company.
  const excess = Math.max(0, value - owed);
  const split = splitPurchaseRefund(value, refund, company?.balance ?? 0);
  const already = items.reduce((s, i) => s + purchaseReturnValue(purchase, i, i.returned_qty), 0);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (anyBad || nothing) return;
        void save(
          () =>
            returnPurchaseItems(
              ctx,
              purchase.id,
              lines.map((l) => ({ purchaseItemId: l.item.id, qty: l.n ?? 0 })),
              refund,
              reason,
            ),
          'purchases.returnedItems',
        ).then((ok) => ok && onClose());
      }}
    >
      <p className="mb-3 text-muted">{t('purchases.returnBody')}</p>
      <table className="w-full">
        <thead>
          <tr className="border-b border-line">
            <th className="py-2 text-left text-sm font-medium text-muted">{t('term.products')}</th>
            <th className="py-2 text-right text-sm font-medium text-muted">
              {t('sales.canReturn')}
            </th>
            <th className="w-32 py-2 text-right text-sm font-medium text-muted">
              {t('sales.returnQty')}
            </th>
          </tr>
        </thead>
        <tbody>
          {lines.map(({ item, left, bad }) => (
            <tr key={item.id} className="border-b border-line">
              <td className="py-2">
                {item.product_name}
                <span className="ml-2 text-sm text-muted">{item.batch_no}</span>
              </td>
              <td className="py-2 text-right">
                <QtyText qty={left} unitsPerPack={1} baseUnit={item.base_unit} />
              </td>
              <td className="py-2 pl-3">
                <input
                  type="text"
                  inputMode="numeric"
                  disabled={left <= 0}
                  value={qty[item.id] ?? ''}
                  onChange={(e) => setQty((q) => ({ ...q, [item.id]: e.target.value }))}
                  aria-label={t('sales.returnQty')}
                  className={cn(
                    'h-10 w-full rounded-lg border border-line-strong bg-surface px-3 text-right disabled:opacity-50',
                    bad && 'border-danger',
                  )}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {anyBad && (
        <p role="alert" className="mt-2 text-sm text-danger">
          {t('errors.returnTooMuch')}
        </p>
      )}
      <SelectField
        className="mt-4"
        label={t('returns.reason')}
        value={reason}
        onChange={(e) => setReason(e.target.value as ReturnReason)}
      >
        {RETURN_REASONS.map((r) => (
          <option key={r} value={r}>
            {t(`returns.reasons.${r}`)}
          </option>
        ))}
      </SelectField>
      <div className="mt-4 grid grid-cols-2 items-start gap-4">
        {excess > 0 ? (
          <fieldset>
            <legend className="mb-1 text-sm font-medium text-muted">
              {t('purchases.excessTitle')}{' '}
              <MoneyText paisa={excess} className="font-semibold text-ink" />
            </legend>
            {(
              [
                ['payable', 'purchases.keepWithCompany'],
                ['auto', 'purchases.cashNow'],
              ] as [PurchaseRefundMode, string][]
            ).map(([value, label]) => (
              <label
                key={value}
                className={cn(
                  'mb-2 flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5',
                  refund === value ? 'border-accent bg-selected' : 'border-line-strong',
                )}
              >
                <input
                  type="radio"
                  name="purchase-refund"
                  className="mt-1 size-4 accent-(--accent)"
                  checked={refund === value}
                  onChange={() => setRefund(value)}
                />
                <span>{t(label)}</span>
              </label>
            ))}
          </fieldset>
        ) : (
          <p className="rounded-lg bg-raised px-4 py-3 text-muted">
            {t('purchases.withinPayable')}
          </p>
        )}
        {/* The adjustment, spelled out before saving. */}
        <dl className="space-y-1 rounded-lg bg-raised px-4 py-3">
          <div className="flex justify-between gap-3">
            <dt className="text-muted">{t('sales.refundValue')}</dt>
            <dd>
              <MoneyText paisa={value} className="text-lg font-semibold" />
            </dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-muted">{t('purchases.offPayable')}</dt>
            <dd>
              <MoneyText paisa={Math.min(value, owed)} />
            </dd>
          </div>
          {excess > 0 && (
            <div className="flex justify-between gap-3">
              <dt className="text-muted">
                {t(split.cash > 0 ? 'purchases.cashFromCompany' : 'purchases.willOwe')}
              </dt>
              <dd>
                <MoneyText paisa={excess} className="font-semibold text-success" />
              </dd>
            </div>
          )}
          <div className="flex justify-between gap-3 border-t border-line pt-1">
            <dt className="font-medium">{t('sales.newTotal')}</dt>
            <dd>
              <MoneyText paisa={purchase.total - already - value} className="font-semibold" />
            </dd>
          </div>
        </dl>
      </div>
      <FormActions>
        <Button variant="outline" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" disabled={saving || anyBad || nothing}>
          {t('purchases.returnItems')}
        </Button>
      </FormActions>
    </form>
  );
}

export function PurchaseDetailPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { settings } = useSettings();
  const { save } = useSave();
  const [confirmVoid, setConfirmVoid] = useState(false);
  const [paying, setPaying] = useState(false);
  const [returning, setReturning] = useState(false);
  const { data: detail, isPending } = useQuery({
    queryKey: ['purchase', id],
    queryFn: () => getPurchase(ctx.db, id),
  });
  if (isPending) return null;
  if (!detail) return <PageHeader title={t('errors.notFound')} backTo="/purchases/list" />;
  const { purchase, items } = detail;
  const done = purchase.status === 'completed';

  const returned = items.reduce((n, i) => n + purchaseReturnValue(purchase, i, i.returned_qty), 0);
  const canReturn = done && items.some((i) => i.returned_qty < i.qty && i.batch_qty > 0);
  const totals: [string, ReactNode][] = [
    ...(returned > 0
      ? ([
          [
            t('sales.originalTotal'),
            <MoneyText key="t" paisa={purchase.total} className="text-muted" />,
          ],
          [
            t('sales.returnedValue'),
            <MoneyText key="r" paisa={-returned} className="text-warning" />,
          ],
          [
            t('sales.netTotal'),
            <MoneyText
              key="n"
              paisa={purchase.total - returned}
              className="text-xl font-semibold"
            />,
          ],
        ] as [string, ReactNode][])
      : ([
          [t('term.subtotal'), <MoneyText key="s" paisa={purchase.subtotal} />],
          [t('term.discount'), <MoneyText key="d" paisa={purchase.discount} />],
          [
            t('term.total'),
            <MoneyText key="t" paisa={purchase.total} className="text-xl font-semibold" />,
          ],
        ] as [string, ReactNode][])),
    [t('term.paid'), <MoneyText key="p" paisa={purchase.paid} />],
    // After a return the memo is settled against what was paid for it.
    purchase.paid > purchase.total - returned
      ? [
          t('purchases.settleOver'),
          <MoneyText
            key="u"
            paisa={purchase.paid - (purchase.total - returned)}
            className="font-semibold text-success"
          />,
        ]
      : [
          t('purchases.settleDue'),
          <MoneyText
            key="u"
            paisa={purchase.total - returned - purchase.paid}
            className={
              purchase.total - returned - purchase.paid > 0 ? 'font-semibold text-danger' : ''
            }
          />,
        ],
  ];

  return (
    <div className="pb-6">
      <PageHeader
        backTo="/purchases/list"
        title={
          <>
            <Link to={`/companies/${purchase.company_id}`} className="hover:underline">
              {purchase.company_name}
            </Link>
            {!done && (
              <Badge tone="danger" className="ml-3 align-middle">
                {t('sales.statusVoid')}
              </Badge>
            )}
          </>
        }
        subtitle={
          <>
            <DateText date={dhakaDateOf(purchase.purchased_at)} />
            {purchase.supplier_invoice_no &&
              ` · ${t('purchases.memoNo')} ${purchase.supplier_invoice_no}`}
            {purchase.sr_name && ` · ${purchase.sr_name}`}
            {purchase.note && ` · ${purchase.note}`}
          </>
        }
        actions={
          done && (
            <>
              {returned === 0 && (
                <Button
                  variant="outline"
                  className="text-danger"
                  onClick={() => setConfirmVoid(true)}
                >
                  <Ban className="size-4" aria-hidden />
                  {t('term.void')}
                </Button>
              )}
              {canReturn && (
                <Button variant="outline" onClick={() => setReturning(true)}>
                  <Undo2 className="size-4" aria-hidden />
                  {t('purchases.returnItems')}
                </Button>
              )}
              <Button onClick={() => setPaying(true)}>
                <HandCoins className="size-5" aria-hidden />
                {t('payable.pay')}
              </Button>
            </>
          )
        }
      />
      <section className="grid grid-cols-5 gap-px overflow-hidden rounded-xl border border-line bg-line shadow-card">
        {totals.map(([label, value]) => (
          <div key={label} className="bg-surface px-4 py-3">
            <p className="text-sm text-muted">{label}</p>
            <div className="mt-0.5">{value}</div>
          </div>
        ))}
      </section>
      <section className="mt-5 overflow-hidden rounded-xl border border-line bg-surface shadow-card">
        <table className="w-full">
          <thead>
            <tr className="border-b border-line bg-raised">
              <th className={th}>{t('term.products')}</th>
              <th className={th}>
                {t('term.batch')} / {t('term.expiry')}
              </th>
              <th className={cn(th, 'text-right')}>{t('stock.qty')}</th>
              <th className={cn(th, 'text-right')}>{t('term.freeQty')}</th>
              <th className={cn(th, 'text-right')}>{t('sales.returnedQty')}</th>
              <th className={cn(th, 'text-right')}>{t('term.purchasePrice')}</th>
              <th className={cn(th, 'text-right')}>{t('term.total')}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => {
              const qty = {
                unitsPerPack: item.units_per_pack,
                baseUnit: item.base_unit,
                packUnit: item.pack_unit,
              };
              return (
                <tr key={item.id} className="border-b border-line last:border-b-0">
                  <td className={td}>
                    <Link
                      to={`/${item.kind}/${item.product_id}`}
                      className="font-medium hover:underline"
                    >
                      {item.product_name}
                    </Link>
                    {item.strength && <span className="ml-2 text-muted">{item.strength}</span>}
                  </td>
                  <td className={cn(td, 'text-muted')}>
                    {item.batch_no ?? '—'}
                    {item.expiry_date && ` · ${formatMonthYear(item.expiry_date, settings.digits)}`}
                  </td>
                  <td className={cn(td, 'text-right')}>
                    <QtyText qty={item.qty} {...qty} />
                  </td>
                  <td className={cn(td, 'text-right')}>
                    {item.free_qty > 0 ? (
                      <QtyText qty={item.free_qty} {...qty} className="text-success" />
                    ) : (
                      dash
                    )}
                  </td>
                  <td className={cn(td, 'text-right')}>
                    {item.returned_qty > 0 ? (
                      <QtyText qty={item.returned_qty} {...qty} className="text-warning" />
                    ) : (
                      dash
                    )}
                  </td>
                  <td className={cn(td, 'text-right')}>
                    <MoneyText paisa={item.purchase_price_per_pack} />
                  </td>
                  <td className={cn(td, 'text-right font-medium')}>
                    <MoneyText paisa={item.line_total} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
      <FormDialog
        open={returning}
        onOpenChange={setReturning}
        title={t('purchases.returnItems')}
        wide
      >
        {returning && (
          <ReturnDialog purchase={purchase} items={items} onClose={() => setReturning(false)} />
        )}
      </FormDialog>
      <PayCompanyDialog companyId={purchase.company_id} open={paying} onOpenChange={setPaying} />
      <ConfirmDialog
        open={confirmVoid}
        onOpenChange={setConfirmVoid}
        title={t('purchases.voidTitle')}
        description={t('purchases.voidBody')}
        confirmLabel={t('sales.voidConfirm')}
        danger
        onConfirm={() => void save(() => voidPurchase(ctx, purchase.id), 'purchases.voided')}
      />
    </div>
  );
}
