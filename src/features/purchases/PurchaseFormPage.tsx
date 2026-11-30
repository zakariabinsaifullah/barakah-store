import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, Save, Trash2 } from 'lucide-react';
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { useApp } from '@/app/appContext';
import { refreshShopData } from '@/app/refresh';
import { useSettings } from '@/app/settingsContext';
import { useLeaveGuard } from '@/app/useLeaveGuard';
import { PageHeader } from '@/components/PageHeader';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Button } from '@/components/ui/button';
import { CheckField, SelectField, TextField } from '@/components/ui/field';
import { MoneyText, QtyText } from '@/components/values';
import { listCompanies, listSrs } from '@/db/repos/companiesRepo';
import {
  BROWSE_LIMIT,
  browseProducts,
  getProduct,
  type ProductListRow,
  searchProducts,
} from '@/db/repos/productsRepo';
import { createPurchase } from '@/db/repos/purchasesRepo';
import { parseExpiryInput, todayDhaka } from '@/domain/dates';
import { parseIntLoose, withDigits } from '@/domain/digits';
import { mulDiv, paisaToInput, toPaisa } from '@/domain/money';
import { cn } from '@/lib/cn';
import { errorKey } from '@/lib/form';
import { useUnitLabel } from '../products/units';

interface Line {
  key: string;
  product: ProductListRow;
  batchNo: string;
  expiry: string;
  /** Typed in packs (or in the base unit when the product has no pack). */
  count: string;
  free: string;
  cost: string;
  mrp: string;
}

/** Lines to start with, e.g. from a company's order list. */
export interface PurchaseStart {
  companyId: string;
  lines?: { productId: string; qty: number }[];
}

const cell =
  'h-10 w-full rounded-lg border border-line-strong bg-surface px-2 placeholder:text-subtle';
const GRID =
  'grid grid-cols-[minmax(9rem,1fr)_6.5rem_6rem_5rem_4.5rem_6rem_6rem_6.5rem_2.25rem] gap-x-2';

export function PurchaseFormPage() {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { settings } = useSettings();
  const unitLabel = useUnitLabel();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const start = useLocation().state as PurchaseStart | null;
  const nextKey = useRef(1);
  const searchRef = useRef<HTMLInputElement>(null);
  const digits = (s: string) => withDigits(s, settings.digits);
  const taka = (p: number | null) => (p == null ? '' : paisaToInput(p, settings.digits));

  const [companyId, setCompanyId] = useState(start?.companyId ?? '');
  const [srId, setSrId] = useState('');
  const [memoNo, setMemoNo] = useState('');
  const [search, setSearch] = useState('');
  const [active, setActive] = useState(0);
  const [lines, setLines] = useState<Line[]>([]);
  const [discount, setDiscount] = useState('');
  const [paid, setPaid] = useState('');
  const [note, setNote] = useState('');
  const [updatePrices, setUpdatePrices] = useState(true);
  const [saving, setSaving] = useState(false);
  // A half-typed company invoice is lost when the page is left: ask first.
  const guard = useLeaveGuard(lines.length > 0);
  const [confirmOdd, setConfirmOdd] = useState(false);
  const term = useDeferredValue(search);

  const { data: companies = [] } = useQuery({
    queryKey: ['companies', '', false],
    queryFn: () => listCompanies(ctx.db),
  });
  const { data: srs = [] } = useQuery({
    queryKey: ['srs', companyId],
    queryFn: () => listSrs(ctx.db, companyId),
    enabled: !!companyId,
  });
  const { data: results = [] } = useQuery({
    queryKey: ['pos-search', term],
    queryFn: () => searchProducts(ctx.db, term),
    enabled: term.trim().length > 0,
  });
  // The same box works as a dropdown: click it (or press ↓) to see the products, type to narrow.
  const [browse, setBrowse] = useState(false);
  const { data: browseRows = [] } = useQuery({
    queryKey: ['pos-browse', companyId],
    queryFn: () => browseProducts(ctx.db, { companyId: companyId || undefined }),
    enabled: browse && !term.trim(),
  });
  const showList = !!search.trim() || browse;
  const list = search.trim() ? results : browse ? browseRows : [];
  const listRef = useRef<HTMLUListElement>(null);
  useEffect(() => {
    listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const newLine = (product: ProductListRow, count = ''): Line => ({
    key: String(nextKey.current++),
    product,
    batchNo: '',
    expiry: '',
    count,
    free: '',
    cost: taka(product.purchase_price_per_pack),
    mrp: taka(product.mrp_per_pack),
  });
  const add = (product: ProductListRow) => {
    setLines((ls) => [...ls, newLine(product)]);
    setSearch('');
    setActive(0);
  };

  // Started from an order list: one line per product, quantity already filled in.
  const startLines = start?.lines;
  useEffect(() => {
    if (!startLines?.length) return;
    void (async () => {
      const made: Line[] = [];
      for (const l of startLines) {
        const product = await getProduct(ctx.db, l.productId);
        if (product) made.push(newLine(product, String(Math.ceil(l.qty / product.units_per_pack))));
      }
      setLines(made);
      navigate('/purchases/new', { replace: true, state: { companyId: start?.companyId } });
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startLines]);

  const update = (key: string, patch: Partial<Line>) =>
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const computed = useMemo(
    () =>
      lines.map((line) => {
        const p = line.product;
        const count = parseIntLoose(line.count || '0');
        const free = parseIntLoose(line.free || '0');
        const cost = toPaisa(line.cost || '0');
        const mrp = toPaisa(line.mrp);
        const expiry = line.expiry.trim() ? parseExpiryInput(line.expiry) : null;
        const bad = {
          count: count === null || free === null || (count ?? 0) + (free ?? 0) <= 0,
          free: free === null,
          cost: cost === null,
          mrp: mrp === null,
          expiry: line.expiry.trim() ? expiry === null : !!p.track_expiry,
        };
        const qty = (count ?? 0) * p.units_per_pack;
        return {
          line,
          bad,
          anyBad: Object.values(bad).some(Boolean),
          qty,
          freeQty: (free ?? 0) * p.units_per_pack,
          cost: cost ?? 0,
          mrp: mrp ?? 0,
          expiry,
          total: mulDiv(qty, cost ?? 0, p.units_per_pack),
        };
      }),
    [lines],
  );
  const subtotal = computed.reduce((s, c) => s + c.total, 0);
  const discountPaisa = toPaisa(discount || '0');
  const total = subtotal - Math.min(discountPaisa ?? 0, subtotal);
  const paidPaisa = toPaisa(paid || '0');
  const due = Math.max(0, total - (paidPaisa ?? 0));

  const problem = !companyId
    ? 'purchases.pickCompany'
    : lines.length === 0
      ? 'errors.emptyCart'
      : computed.some((c) => c.anyBad)
        ? 'pos.fixLines'
        : discountPaisa === null || paidPaisa === null
          ? 'errors.badAmount'
          : null;

  // A purchase cannot be edited after saving, so the two commonest slips are asked about first:
  // an expiry that has already passed, and a selling price below the buying price.
  const today = todayDhaka();
  const names = (list: typeof computed) => list.map((c) => c.line.product.name).join(', ');
  const expiredLines = computed.filter((c) => c.expiry !== null && c.expiry < today);
  const lossLines = computed.filter((c) => c.mrp > 0 && c.mrp < c.cost);

  const save = async (sure = false) => {
    if (saving) return;
    if (problem) return void toast.error(t(problem));
    if (!sure && (expiredLines.length > 0 || lossLines.length > 0)) {
      setConfirmOdd(true);
      return;
    }
    setSaving(true);
    try {
      const id = await createPurchase(ctx, {
        companyId,
        srId: srId || null,
        supplierInvoiceNo: memoNo,
        lines: computed.map((c) => ({
          productId: c.line.product.id,
          batchNo: c.line.batchNo,
          expiryDate: c.expiry,
          qty: c.qty,
          freeQty: c.freeQty,
          costPerPack: c.cost,
          mrpPerPack: c.mrp,
        })),
        discount: discountPaisa ?? 0,
        paid: paidPaisa ?? 0,
        note,
        updatePrices,
      });
      await refreshShopData(queryClient);
      toast.success(t('purchases.saved'));
      guard.allow();
      navigate(`/purchases/${id}`);
    } catch (e) {
      console.error(e);
      toast.error(t(errorKey(e)));
      setSaving(false);
    }
  };

  const row = 'flex items-center justify-between gap-3';
  const money =
    'h-10 w-32 rounded-lg border border-line-strong bg-surface px-3 text-right tabular-nums';
  return (
    <div className="flex h-full flex-col">
      <PageHeader title={t('nav.purchasesNew')} />
      <div className="flex min-h-0 flex-1 gap-4">
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="mb-3 grid grid-cols-3 gap-3">
            <SelectField
              label={t('term.company')}
              required
              value={companyId}
              onChange={(e) => {
                setCompanyId(e.target.value);
                setSrId('');
              }}
            >
              <option value="">{t('purchases.pickCompany')}</option>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </SelectField>
            <SelectField
              label={t('term.sr')}
              value={srId}
              onChange={(e) => setSrId(e.target.value)}
              disabled={!companyId}
            >
              <option value="">—</option>
              {srs.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </SelectField>
            <TextField
              label={t('purchases.memoNo')}
              value={memoNo}
              onChange={(e) => setMemoNo(e.target.value)}
            />
          </div>

          <div className="relative mb-3">
            <input
              ref={searchRef}
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setActive(0);
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  if (!showList) setBrowse(true);
                  else setActive((i) => Math.min(i + 1, list.length - 1));
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setActive((i) => Math.max(i - 1, 0));
                } else if (e.key === 'Enter' && list[active]) {
                  e.preventDefault();
                  setBrowse(false);
                  add(list[active]);
                } else if (e.key === 'Escape') {
                  setBrowse(false);
                  setSearch('');
                }
              }}
              onClick={() => setBrowse(true)}
              onBlur={() => setBrowse(false)}
              placeholder={t('purchases.searchPlaceholder')}
              aria-label={t('purchases.searchPlaceholder')}
              autoComplete="off"
              spellCheck={false}
              className="h-11 w-full rounded-xl border border-line-strong bg-surface pr-12 pl-4 placeholder:text-subtle"
            />
            <button
              type="button"
              tabIndex={-1}
              title={t('pos.browse')}
              aria-label={t('pos.browse')}
              aria-expanded={showList}
              // Keep the typing cursor in the box while opening or closing the list.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setBrowse((open) => !open);
                searchRef.current?.focus();
              }}
              className="absolute top-0 right-0 flex h-11 w-12 items-center justify-center rounded-r-xl text-muted hover:text-ink"
            >
              <ChevronDown
                className={cn('size-5 transition-transform', showList && 'rotate-180')}
                aria-hidden
              />
            </button>

            {showList && (
              <ul
                ref={listRef}
                // A click in the list must not take the cursor out of the search box.
                onMouseDown={(e) => e.preventDefault()}
                className="absolute z-20 mt-1 max-h-[50vh] w-full overflow-y-auto rounded-xl border border-line bg-surface shadow-xl"
              >
                {list.length === 0 && (
                  <li className="px-4 py-3 text-muted">{t('common.nothingFound')}</li>
                )}
                {list.map((p, i) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      data-active={i === active}
                      onMouseEnter={() => setActive(i)}
                      onClick={() => {
                        setBrowse(false);
                        add(p);
                      }}
                      className={cn(
                        'flex w-full items-center gap-4 px-4 py-2 text-left',
                        i === active && 'bg-selected',
                      )}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="font-medium">{p.name}</span>
                        {p.strength && <span className="ml-2 text-muted">{p.strength}</span>}
                        <span className="ml-3 text-sm text-muted">{p.company_name}</span>
                      </span>
                      <QtyText
                        qty={p.stock_qty}
                        unitsPerPack={p.units_per_pack}
                        baseUnit={p.base_unit}
                        packUnit={p.pack_unit}
                        className="text-muted"
                      />
                    </button>
                  </li>
                ))}
                {!search.trim() && list.length >= BROWSE_LIMIT && (
                  <li className="border-t border-line px-4 py-2 text-sm text-muted">
                    {t('pos.browseMore')}
                  </li>
                )}
              </ul>
            )}
          </div>

          {/* On a 1366 px screen the columns are wider than the space: the heading and the rows
              scroll sideways together, so the total and the delete button are never cut off. */}
          <div className="flex min-h-0 flex-1 flex-col overflow-x-auto rounded-xl border border-line bg-surface shadow-card">
            <div className="flex min-h-0 min-w-[58rem] flex-1 flex-col">
              <div
                className={cn(
                  GRID,
                  'border-b border-line bg-raised px-4 py-2.5 text-sm font-medium text-muted',
                )}
              >
                <div>{t('term.products')}</div>
                <div>{t('term.batch')}</div>
                <div>{t('term.expiry')}</div>
                <div>{t('stock.qty')}</div>
                <div>{t('term.freeQty')}</div>
                <div className="text-right">{t('term.purchasePrice')}</div>
                <div className="text-right">{t('term.mrp')}</div>
                <div className="text-right">{t('term.total')}</div>
                <div />
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto">
                {lines.length === 0 && (
                  <p className="px-6 py-12 text-center text-muted">{t('purchases.emptyLines')}</p>
                )}
                {computed.map(({ line, bad, total: lineTotal }) => {
                  const p = line.product;
                  const unit = unitLabel(
                    p.units_per_pack > 1 && p.pack_unit ? p.pack_unit : p.base_unit,
                  );
                  const input = (field: keyof Line, isBad: boolean, extra = '') => ({
                    value: line[field] as string,
                    onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
                      update(line.key, { [field]: e.target.value }),
                    className: cn(cell, extra, isBad && 'border-danger'),
                  });
                  return (
                    <div
                      key={line.key}
                      className={cn(GRID, 'items-center border-b border-line px-4 py-2')}
                    >
                      <div className="min-w-0">
                        <span className="font-medium">{p.name}</span>
                        {p.strength && <span className="ml-2 text-muted">{p.strength}</span>}
                        <span className="block text-sm text-muted">{unit}</span>
                      </div>
                      <input
                        type="text"
                        aria-label={t('stock.batchNo')}
                        {...input('batchNo', false)}
                      />
                      <input
                        type="text"
                        aria-label={t('term.expiry')}
                        placeholder={digits('08/2027')}
                        {...input('expiry', bad.expiry)}
                      />
                      <input
                        type="text"
                        inputMode="numeric"
                        aria-label={t('stock.qty')}
                        {...input('count', bad.count, 'text-right')}
                      />
                      <input
                        type="text"
                        inputMode="numeric"
                        aria-label={t('term.freeQty')}
                        {...input('free', bad.free, 'text-right')}
                      />
                      <input
                        type="text"
                        inputMode="decimal"
                        aria-label={t('term.purchasePrice')}
                        {...input('cost', bad.cost, 'text-right')}
                      />
                      <input
                        type="text"
                        inputMode="decimal"
                        aria-label={t('term.mrp')}
                        {...input('mrp', bad.mrp, 'text-right')}
                      />
                      <MoneyText paisa={lineTotal} className="text-right font-semibold" />
                      <button
                        type="button"
                        onClick={() => setLines((ls) => ls.filter((l) => l.key !== line.key))}
                        aria-label={t('pos.removeLine')}
                        title={t('pos.removeLine')}
                        className="flex size-9 items-center justify-center rounded-lg text-muted hover:bg-raised hover:text-danger"
                      >
                        <Trash2 className="size-4" aria-hidden />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        <aside className="flex w-72 shrink-0 flex-col gap-3 overflow-y-auto rounded-xl border border-line bg-surface p-4 shadow-card">
          <div className={row}>
            <span className="text-muted">{t('term.subtotal')}</span>
            <MoneyText paisa={subtotal} />
          </div>
          <div className={row}>
            <label htmlFor="pur-discount" className="text-muted">
              {t('term.discount')}
            </label>
            <input
              id="pur-discount"
              type="text"
              inputMode="decimal"
              value={discount}
              onChange={(e) => setDiscount(e.target.value)}
              className={cn(money, discountPaisa === null && 'border-danger')}
            />
          </div>
          <div className={cn(row, 'border-t border-line pt-3')}>
            <span className="text-lg font-semibold">{t('term.total')}</span>
            <MoneyText paisa={total} className="text-2xl font-bold" />
          </div>
          <div className={row}>
            <label htmlFor="pur-paid" className="text-muted">
              {t('purchases.paidNow')}
            </label>
            <input
              id="pur-paid"
              type="text"
              inputMode="decimal"
              value={paid}
              onChange={(e) => setPaid(e.target.value)}
              className={cn(money, paidPaisa === null && 'border-danger')}
            />
          </div>
          <div className={row}>
            <span className="text-muted">{t('purchases.dueToCompany')}</span>
            <MoneyText
              paisa={due}
              className={cn('text-lg font-semibold', due > 0 && 'text-danger')}
            />
          </div>
          <CheckField
            label={t('purchases.updatePrices')}
            checked={updatePrices}
            onChange={(e) => setUpdatePrices(e.target.checked)}
          />
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={t('common.note')}
            aria-label={t('common.note')}
            className="h-10 w-full rounded-lg border border-line-strong bg-surface px-3 placeholder:text-subtle"
          />
          <Button className="mt-auto h-11 text-lg" disabled={saving} onClick={() => void save()}>
            <Save className="size-5" aria-hidden />
            {t('common.save')}
          </Button>
        </aside>
      </div>
      <ConfirmDialog
        open={confirmOdd}
        onOpenChange={setConfirmOdd}
        title={t('purchases.checkTitle')}
        description={
          <>
            {expiredLines.length > 0 && (
              <span className="block">
                {t('purchases.checkExpired', { names: names(expiredLines) })}
              </span>
            )}
            {lossLines.length > 0 && (
              <span className="block">{t('purchases.checkMrp', { names: names(lossLines) })}</span>
            )}
          </>
        }
        confirmLabel={t('purchases.saveAnyway')}
        cancelLabel={t('purchases.goBack')}
        onConfirm={() => void save(true)}
      />
      {guard.dialog}
    </div>
  );
}
