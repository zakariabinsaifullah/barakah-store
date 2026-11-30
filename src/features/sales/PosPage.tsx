import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, PauseCircle, Printer, Save, Trash2, X } from 'lucide-react';
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { useApp } from '@/app/appContext';
import { type PosInput, takePosInputs } from '@/bridge/bridge';
import { refreshShopData } from '@/app/refresh';
import { useSettings } from '@/app/settingsContext';
import { useLeaveGuard } from '@/app/useLeaveGuard';
import { useSaleSettings } from '@/app/useShopData';
import { autoBackup } from '@/backup/backup';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DatePicker } from '@/components/ui/date-picker';
import { Select } from '@/components/ui/select';
import { MoneyText, QtyText } from '@/components/values';
import { type CustomerListRow, getCustomer } from '@/db/repos/customersRepo';
import {
  getProduct,
  listAlternatives,
  listBatches,
  type ProductListRow,
  BROWSE_LIMIT,
  browseProducts,
  searchProducts,
  findByBarcode,
} from '@/db/repos/productsRepo';
import { createSale, getSale, type SaleInput } from '@/db/repos/salesRepo';
import type { BatchStockRow, PaymentMethod } from '@/db/schema';
import { computeTotals, parseDiscount, priceSplits, qtyForAmount } from '@/domain/cart';
import { daysBetween, formatMonthYear, todayDhaka } from '@/domain/dates';
import { parseIntLoose, withDigits } from '@/domain/digits';
import { isExpired, planLine } from '@/domain/fefo';
import { formatTaka, mulDiv, paisaToInput, toPaisa } from '@/domain/money';
import { MEASURED_UNITS, parseQty } from '@/domain/qty';
import { productIdFromCode } from '@/domain/productCode';
import { spokenProduct } from '@/domain/voice';
import { cn } from '@/lib/cn';
import { isDialogOpen } from '@/lib/dom';
import { errorKey } from '@/lib/form';
import { currentSyncManager } from '@/sync/manager';
import { ExpiryBadge } from '../products/ExpiryBadge';
import { useUnitLabel } from '../products/units';
import { CustomerPicker } from './CustomerPicker';
import { MemoPrint } from './Memo';
import { QuickButtons } from './QuickButtons';

/** `money`: the cashier types the taka and the app works out the quantity. */
type Unit = 'pack' | 'loose' | 'money';

interface CartLine {
  key: string;
  product: ProductListRow;
  batches: BatchStockRow[];
  unit: Unit;
  /** What the cashier typed, in the chosen unit. */
  count: string;
  /** Hand-picked batch; null = automatic (earliest expiry first). */
  batchId: string | null;
  /** Line discount as typed (taka). */
  discount: string;
}

interface Held {
  id: number;
  lines: CartLine[];
  customer: CustomerListRow | null;
  discount: string;
  paid: string | null;
  paidAtTotal: number | null;
  method: PaymentMethod;
  promiseDate: string;
  note: string;
}

const METHODS: PaymentMethod[] = ['cash', 'bkash', 'nagad', 'rocket'];
const MAX_HOLDS = 5;
/** A barcode or spoken words from the phone are only used while they are this fresh. */
const PHONE_INPUT_MAX_AGE_MS = 15_000;
const inputClass =
  'h-10 w-full rounded-lg border border-line-strong bg-surface px-3 text-right tabular-nums placeholder:text-subtle';

const hasPack = (p: ProductListRow) => p.units_per_pack > 1 && !!p.pack_unit;
const defaultUnit = (p: ProductListRow): Unit => (hasPack(p) ? 'pack' : 'loose');
/** The ways a product can be counted at the till, in the order Tab goes through them. */
const unitsOf = (p: ProductListRow): Unit[] => {
  const single = !hasPack(p) || !!p.allow_loose_sale;
  return [
    ...(hasPack(p) ? (['pack'] as Unit[]) : []),
    ...(single ? (['loose', 'money'] as Unit[]) : []),
  ];
};

export function PosPage() {
  const { t } = useTranslation();
  const app = useApp();
  const { ctx, deviceCode } = app;
  const { settings } = useSettings();
  const sale = useSaleSettings();
  const unitLabel = useUnitLabel();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const today = todayDhaka();
  const digits = (s: string) => withDigits(s, settings.digits);

  const searchRef = useRef<HTMLInputElement>(null);
  const customerRef = useRef<HTMLInputElement>(null);
  const qtyRefs = useRef(new Map<string, HTMLInputElement>());
  const nextKey = useRef(1);

  const [search, setSearch] = useState('');
  const [active, setActive] = useState(0);
  const [lines, setLines] = useState<CartLine[]>([]);
  const [customer, setCustomer] = useState<CustomerListRow | null>(null);
  const [discount, setDiscount] = useState('');
  /** null = "paid" follows the total. */
  const [paid, setPaid] = useState<string | null>(null);
  /** The memo total at the moment "paid" was typed; null while paid follows the total. */
  const [paidAtTotal, setPaidAtTotal] = useState<number | null>(null);
  const [confirmPaid, setConfirmPaid] = useState<null | { print: boolean }>(null);
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [promiseDate, setPromiseDate] = useState('');
  const [note, setNote] = useState('');
  const [holds, setHolds] = useState<Held[]>([]);
  const [outOfStock, setOutOfStock] = useState<{
    product: ProductListRow;
    batches: BatchStockRow[];
    alternatives: ProductListRow[];
  } | null>(null);
  const [confirmOversell, setConfirmOversell] = useState<null | { print: boolean }>(null);
  const [saving, setSaving] = useState(false);
  const [printId, setPrintId] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  // A cart or parked carts are lost when the page is left: ask first.
  const guard = useLeaveGuard(lines.length > 0 || holds.length > 0);

  const term = useDeferredValue(search);
  const { data: results = [] } = useQuery({
    queryKey: ['pos-search', term],
    queryFn: () => searchProducts(ctx.db, term),
    enabled: term.trim().length > 0,
  });
  // The same box works as a dropdown: click it (or press ↓) to see the products, type to narrow.
  const [browse, setBrowse] = useState(false);
  const { data: browseRows = [] } = useQuery({
    queryKey: ['pos-browse'],
    queryFn: () => browseProducts(ctx.db),
    enabled: browse && !term.trim(),
  });
  const showList = !!search.trim() || browse;
  const list = search.trim() ? results : browse ? browseRows : [];
  const listRef = useRef<HTMLUListElement>(null);
  useEffect(() => {
    listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const focusSearch = useCallback(() => {
    searchRef.current?.focus();
    searchRef.current?.select();
  }, []);
  // The quantity box of a new line only exists after React has drawn it, so focus waits for that.
  const pendingFocus = useRef<string | null>(null);
  const focusQty = (key: string) => {
    pendingFocus.current = key;
  };
  useEffect(() => {
    const key = pendingFocus.current;
    const el = key ? qtyRefs.current.get(key) : undefined;
    if (!el) return;
    pendingFocus.current = null;
    el.focus();
    el.select();
  });

  // ───────── cart maths (the same rules the repository applies when saving) ─────────
  const computed = useMemo(
    () =>
      lines.map((line) => {
        // A part of a pack may be typed ("1.5" kg, "0.5" strip) when pieces can be sold;
        // otherwise only whole numbers.
        const perUnit = line.unit === 'pack' ? line.product.units_per_pack : 1;
        const options = { batchId: line.batchId, allowExpired: !sale.blockExpired };
        let qty: number;
        // Set when the line is charged exactly the money typed (goods kept by weight or volume).
        let amount: number | null = null;
        if (line.unit === 'money') {
          const typed = toPaisa(line.count || '0') ?? 0;
          const measured = MEASURED_UNITS.includes(line.product.base_unit);
          const inUse = planLine(line.batches, 1, today, options).splits[0]?.batch;
          qty = qtyForAmount(typed, {
            mrpPerPack: inUse?.mrp_per_pack ?? line.product.mrp_per_pack,
            unitsPerPack: inUse?.units_per_pack ?? line.product.units_per_pack,
            measured,
            loosePrice: line.product.loose_price,
          });
          if (measured && qty > 0) amount = typed;
        } else {
          qty =
            (line.unit === 'pack' && !line.product.allow_loose_sale
              ? (parseIntLoose(line.count) ?? 0) * perUnit
              : parseQty(line.count, perUnit)) || 0;
        }
        const lineDiscount = toPaisa(line.discount || '0');
        if (qty === 0 || lineDiscount === null) {
          return { line, qty, amount, plan: null, priced: [], total: 0, bad: true };
        }
        const plan = planLine(line.batches, qty, today, options);
        const priced = plan.error
          ? []
          : priceSplits(plan.splits, lineDiscount, line.product.loose_price, amount);
        return {
          line,
          qty,
          amount,
          plan,
          priced,
          total: priced.reduce((s, p) => s + p.lineTotal, 0),
          bad: !!plan.error,
        };
      }),
    [lines, today, sale.blockExpired],
  );
  const subtotal = computed.reduce((s, c) => s + c.total, 0);
  const discountPaisa = parseDiscount(discount, subtotal);
  const totals = computeTotals(subtotal, discountPaisa ?? 0, sale.roundToTaka);
  const paidPaisa = paid === null ? totals.total : toPaisa(paid || '0');
  const due = paidPaisa === null ? 0 : Math.max(0, totals.total - paidPaisa);
  const change = paidPaisa === null ? 0 : Math.max(0, paidPaisa - totals.total);
  // "Paid" was typed for a different total (an item was added or changed afterwards). The
  // difference would quietly become a due, so the cashier is asked to look again.
  const paidStale = paid !== null && paidAtTotal !== null && paidAtTotal !== totals.total;
  const anyBad = computed.some((c) => c.bad);
  const oversold = computed.filter((c) => (c.plan?.shortfall ?? 0) > 0);
  const overLimit =
    customer?.credit_limit != null && due > 0 && customer.balance + due > customer.credit_limit;

  // ───────── cart actions ─────────
  const addLine = (
    product: ProductListRow,
    batches: BatchStockRow[],
    unit = defaultUnit(product),
    count = '1',
  ) => {
    const key = String(nextKey.current++);
    setLines((ls) => [...ls, { key, product, batches, unit, count, batchId: null, discount: '' }]);
    setOutOfStock(null);
    setSearch('');
    setActive(0);
    focusQty(key);
  };

  /** A database problem while building the cart is shown, never swallowed. */
  const report = (e: unknown) => {
    console.error(e);
    toast.error(t(errorKey(e)));
  };

  /**
   * Enter in the search box. The list on screen can be a moment behind what was typed (a fast
   * typist, or a barcode scanner that sends the code and Enter at once), so unless the list
   * is for exactly this text the search is run again and its first result is taken.
   */
  const pickFromSearch = async () => {
    const text = search;
    // A scanned barcode is one unbroken code: when it is exactly one product's barcode, that
    // product goes in, whatever else the search might have matched.
    // (The shop's own QR label is "BKS-P:" and the product id.)
    if (/^[0-9A-Za-z-]{6,}$/.test(text.trim()) || productIdFromCode(text)) {
      const scanned = await findByBarcode(ctx.db, text);
      if (scanned) {
        await addProduct(scanned);
        return;
      }
    }
    if (!text.trim() || (term === text && list[active])) {
      if (list[active]) await addProduct(list[active]);
      return;
    }
    const rows = await queryClient.fetchQuery({
      queryKey: ['pos-search', text],
      queryFn: () => searchProducts(ctx.db, text),
    });
    if (rows[0]) await addProduct(rows[0]);
  };

  const addProduct = async (product: ProductListRow) => {
    const existing = lines.find((l) => l.product.id === product.id);
    if (existing) {
      // One more of it; a typed part-quantity ("1.5") is left as it is.
      const n = existing.unit === 'money' ? null : parseIntLoose(existing.count);
      if (n !== null) updateLine(existing.key, { count: String(n + 1) });
      setSearch('');
      focusQty(existing.key);
      return;
    }
    const batches = await listBatches(ctx.db, product.id);
    const plan = planLine(batches, 1, today, { allowExpired: !sale.blockExpired });
    if (plan.error) {
      toast.error(t(`errors.${plan.error}`));
      setSearch('');
      return;
    }
    if (plan.shortfall > 0) {
      setOutOfStock({ product, batches, alternatives: await listAlternatives(ctx.db, product) });
      setSearch('');
      return;
    }
    addLine(product, batches);
  };

  const updateLine = (key: string, patch: Partial<CartLine>) =>
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const removeLine = (key: string) => {
    setLines((ls) => ls.filter((l) => l.key !== key));
    focusSearch();
  };
  const toggleUnit = (line: CartLine) => {
    const choices = unitsOf(line.product);
    if (choices.length < 2) return;
    const next = choices[(choices.indexOf(line.unit) + 1) % choices.length] as Unit;
    // The number typed means something else in the new unit: start again from empty for money.
    updateLine(line.key, {
      unit: next,
      ...(next === 'money' || line.unit === 'money' ? { count: next === 'money' ? '' : '1' } : {}),
    });
  };

  const reset = () => {
    setLines([]);
    setCustomer(null);
    setDiscount('');
    setPaid(null);
    setPaidAtTotal(null);
    setMethod('cash');
    setPromiseDate('');
    setNote('');
    setOutOfStock(null);
    setSearch('');
    focusSearch();
  };

  const hold = () => {
    if (lines.length === 0) return;
    if (holds.length >= MAX_HOLDS) {
      toast.error(t('pos.holdFull', { count: digits(String(MAX_HOLDS)) }));
      return;
    }
    setHolds((h) => [
      ...h,
      { id: Date.now(), lines, customer, discount, paid, paidAtTotal, method, promiseDate, note },
    ]);
    reset();
  };
  const resume = async (held: Held) => {
    if (lines.length > 0) {
      toast.error(t('pos.resumeBlocked'));
      return;
    }
    // Stock may have changed while the cart was parked.
    const fresh = await Promise.all(
      held.lines.map(async (l) => ({ ...l, batches: await listBatches(ctx.db, l.product.id) })),
    );
    setLines(fresh);
    setCustomer(held.customer);
    setDiscount(held.discount);
    setPaid(held.paid);
    setPaidAtTotal(held.paidAtTotal);
    setMethod(held.method);
    setPromiseDate(held.promiseDate);
    setNote(held.note);
    setHolds((h) => h.filter((x) => x.id !== held.id));
    focusSearch();
  };

  // ───────── from the phone: a scanned barcode or spoken words (PLAN §21) ─────────
  // Only a suggestion: a barcode adds its one product like a scan at the PC would; spoken
  // words fill the search box, and the cashier picks with Enter.
  const fromPhone = useRef<(input: PosInput) => Promise<void>>(async () => undefined);
  fromPhone.current = async (input) => {
    if (input.kind === 'barcode') {
      const product = await findByBarcode(ctx.db, input.text);
      if (product) {
        toast.success(t('pos.phoneBarcode', { name: product.name }));
        await addProduct(product);
        return;
      }
      toast.error(t('pos.phoneBarcodeUnknown', { code: input.text }));
      setSearch(input.text);
      focusSearch();
      return;
    }
    // The first way of hearing it that finds a product is used.
    const heard = [input.text, ...input.alts].map(spokenProduct).filter(Boolean);
    let chosen = heard[0] ?? '';
    for (const words of heard) {
      if ((await searchProducts(ctx.db, words, 1)).length > 0) {
        chosen = words;
        break;
      }
    }
    if (!chosen) return;
    toast(t('pos.phoneVoice', { text: input.text }));
    setBrowse(false);
    setSearch(chosen);
    setActive(0);
    focusSearch();
  };
  useEffect(() => {
    const timer = window.setInterval(() => {
      void takePosInputs()
        .then(async (inputs) => {
          // Old ones (sent while nobody was at this screen) are ignored.
          for (const input of inputs.filter((i) => Date.now() - i.at < PHONE_INPUT_MAX_AGE_MS)) {
            if (isDialogOpen()) break;
            await fromPhone.current(input);
          }
        })
        .catch(() => undefined);
    }, 700);
    return () => window.clearInterval(timer);
  }, []);

  // "কপি করে নতুন বিক্রি": start a cart from an old sale.
  const copyFrom = (location.state as { copyFrom?: string } | null)?.copyFrom;
  useEffect(() => {
    if (!copyFrom) return;
    void (async () => {
      const detail = await getSale(ctx.db, copyFrom);
      if (!detail) return;
      const qtyByProduct = new Map<string, number>();
      for (const item of detail.items) {
        qtyByProduct.set(item.product_id, (qtyByProduct.get(item.product_id) ?? 0) + item.qty);
      }
      const copied: CartLine[] = [];
      for (const [productId, qty] of qtyByProduct) {
        const product = await getProduct(ctx.db, productId);
        if (!product || !product.is_active) continue;
        const packs = hasPack(product) && qty % product.units_per_pack === 0;
        copied.push({
          key: String(nextKey.current++),
          product,
          batches: await listBatches(ctx.db, productId),
          unit: packs ? 'pack' : 'loose',
          count: String(packs ? qty / product.units_per_pack : qty),
          batchId: null,
          discount: '',
        });
      }
      setLines(copied);
      if (detail.sale.customer_id) setCustomer(await getCustomer(ctx.db, detail.sale.customer_id));
      navigate('/sales/new', { replace: true, state: null });
    })().catch((e: unknown) => {
      console.error(e);
      toast.error(t(errorKey(e)));
    });
  }, [copyFrom, ctx.db, navigate, t]);

  // ───────── save ─────────
  const problem =
    lines.length === 0
      ? 'errors.emptyCart'
      : anyBad
        ? 'pos.fixLines'
        : discountPaisa === null
          ? 'errors.badAmount'
          : paidPaisa === null
            ? 'errors.badAmount'
            : due > 0 && !customer
              ? 'errors.walkInNoDue'
              : null;

  const save = async (print: boolean, allowOversell = false, paidChecked = false) => {
    if (saving) return;
    if (problem) {
      toast.error(t(problem));
      return;
    }
    if (paidStale && !paidChecked) {
      setConfirmPaid({ print });
      return;
    }
    if (oversold.length > 0 && !allowOversell) {
      setConfirmOversell({ print });
      return;
    }
    const input: SaleInput = {
      customerId: customer?.id ?? null,
      lines: computed.map((c) => ({
        productId: c.line.product.id,
        qty: c.qty,
        amount: c.amount,
        batchId: c.line.batchId,
        lineDiscount: toPaisa(c.line.discount || '0') ?? 0,
      })),
      discount: discountPaisa ?? 0,
      paid: paidPaisa ?? 0,
      paymentMethod: method,
      note,
      promiseDate: due > 0 && promiseDate ? promiseDate : null,
      roundToTaka: sale.roundToTaka,
      allowOversell,
      allowExpired: !sale.blockExpired,
    };
    setSaving(true);
    try {
      const result = await createSale(ctx, deviceCode, input, today);
      // The lists refresh in the background: the cashier does not wait for them.
      void refreshShopData(queryClient);
      toast.success(t('pos.saved', { invoice: digits(result.invoiceNo) }));
      if (print) setPrintId(result.id);
      // Upload this sale a few seconds from now (if cloud sync is on).
      currentSyncManager()?.requestSoon();
      // A backup is taken by itself after every 100 sales.
      autoBackup(app, 'sale')
        .then((made) => {
          if (made) void queryClient.invalidateQueries({ queryKey: ['backup-state'] });
        })
        .catch((e: unknown) => console.error(e));
      reset();
    } catch (e) {
      console.error(e);
      toast.error(t(errorKey(e)));
    } finally {
      setSaving(false);
    }
  };

  // Keyboard: Ctrl+S save, F3 product search, F4 customer search.
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        // Never while a form window is open (Ctrl+S there is meant for that form, not for the
        // cart behind it), and not again and again while the keys are held down.
        if (e.repeat || isDialogOpen()) return;
        void saveRef.current(false);
      } else if (e.key === 'F3') {
        e.preventDefault();
        focusSearch();
      } else if (e.key === 'F4') {
        e.preventDefault();
        customerRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [focusSearch]);

  const row = 'flex items-center justify-between gap-3';
  return (
    <div className="flex h-full gap-4">
      {/* ───────── left: search + cart ───────── */}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="relative mb-3">
          <input
            ref={searchRef}
            type="text"
            autoFocus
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
              } else if (e.key === 'Enter' && (list[active] || search.trim())) {
                e.preventDefault();
                setBrowse(false);
                void pickFromSearch().catch(report);
              } else if (e.key === 'Escape') {
                setBrowse(false);
                setSearch('');
              }
            }}
            onClick={() => setBrowse(true)}
            onBlur={() => setBrowse(false)}
            placeholder={t('pos.searchPlaceholder')}
            aria-label={t('pos.searchPlaceholder')}
            autoComplete="off"
            spellCheck={false}
            className="h-12 w-full rounded-xl border border-line-strong bg-surface pr-12 pl-4 text-lg placeholder:text-subtle"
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
            className="absolute top-0 right-0 flex h-12 w-12 items-center justify-center rounded-r-xl text-muted hover:text-ink"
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
              className="absolute z-20 mt-1 max-h-[60vh] w-full overflow-y-auto rounded-xl border border-line bg-surface shadow-xl"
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
                      void addProduct(p).catch(report);
                    }}
                    className={cn(
                      'flex w-full items-center gap-4 px-4 py-2 text-left',
                      i === active && 'bg-selected',
                    )}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="font-medium">{p.name}</span>
                      {p.strength && <span className="ml-2 text-muted">{p.strength}</span>}
                      {!!p.rx_required && (
                        <Badge tone="accent" className="ml-2">
                          {t('products.rx')}
                        </Badge>
                      )}
                      <span className="block text-sm text-muted">
                        {[
                          p.generic_name ?? p.category,
                          p.indication,
                          p.company_name,
                          p.rack && digits(p.rack),
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </span>
                    <ExpiryBadge date={p.nearest_expiry} today={today} />
                    <span className="w-36 text-right">
                      {p.stock_qty > 0 ? (
                        <QtyText
                          qty={p.stock_qty}
                          unitsPerPack={p.units_per_pack}
                          baseUnit={p.base_unit}
                          packUnit={p.pack_unit}
                        />
                      ) : (
                        <Badge tone="danger">{t('term.stockOut')}</Badge>
                      )}
                    </span>
                    <MoneyText paisa={p.mrp_per_pack} className="w-20 text-right font-medium" />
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

        <QuickButtons onPick={(p) => void addProduct(p).catch(report)} />
        {outOfStock && (
          <div className="mb-3 rounded-xl border border-warning/40 bg-warning/10 p-4">
            <div className="flex flex-wrap items-center gap-3">
              <p className="flex-1 font-medium">
                {t('pos.outOfStock', { name: outOfStock.product.name })}
              </p>
              <Button
                variant="outline"
                onClick={() => addLine(outOfStock.product, outOfStock.batches)}
              >
                {t('pos.addAnyway')}
              </Button>
              <Button
                variant="ghost"
                onClick={() => setOutOfStock(null)}
                aria-label={t('common.close')}
              >
                <X className="size-4" aria-hidden />
              </Button>
            </div>
            {outOfStock.alternatives.length > 0 && (
              <>
                <p className="mt-2 text-sm text-muted">{t('term.alternatives')}</p>
                <div className="mt-1 flex flex-wrap gap-2">
                  {outOfStock.alternatives.map((a) => (
                    <Button
                      key={a.id}
                      variant="outline"
                      onClick={() => void addProduct(a).catch(report)}
                    >
                      {a.name}
                      <span className="text-muted">{a.company_name}</span>
                      <MoneyText paisa={a.mrp_per_pack} />
                    </Button>
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-line bg-surface shadow-card">
          <div className="grid grid-cols-[minmax(12rem,1fr)_10rem_5rem_6rem_2.25rem] gap-x-3 border-b border-line bg-raised px-4 py-2.5 text-sm font-medium text-muted">
            <div>{t('term.products')}</div>
            <div>{t('stock.qty')}</div>
            <div className="text-right">{t('term.discount')}</div>
            <div className="text-right">{t('term.total')}</div>
            <div />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {lines.length === 0 && (
              <p className="px-6 py-14 text-center text-muted">{t('pos.emptyCart')}</p>
            )}
            {computed.map(({ line, qty, plan, priced, total }) => {
              const p = line.product;
              const canToggle = unitsOf(p).length > 1;
              const stockNow = line.batches
                .filter((b) => !isExpired(b, today))
                .reduce((s, b) => s + Math.max(b.qty, 0), 0);
              return (
                <div
                  key={line.key}
                  className="grid grid-cols-[minmax(12rem,1fr)_10rem_5rem_6rem_2.25rem] items-center gap-x-3 border-b border-line px-4 py-2.5"
                >
                  <div className="min-w-0">
                    <span className="font-medium">{p.name}</span>
                    {p.strength && <span className="ml-2 text-muted">{p.strength}</span>}
                    {!!p.rx_required && (
                      <Badge tone="accent" className="ml-2">
                        {t('products.rx')}
                      </Badge>
                    )}
                    {plan?.error && (
                      <p className="text-sm text-danger">{t(`errors.${plan.error}`)}</p>
                    )}
                    {!!plan?.shortfall && (
                      <p className="text-sm text-danger">
                        {t('pos.inStock')}{' '}
                        <QtyText
                          qty={stockNow}
                          unitsPerPack={p.units_per_pack}
                          baseUnit={p.base_unit}
                          packUnit={p.pack_unit}
                        />
                      </p>
                    )}
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 text-sm">
                      <Select
                        value={line.batchId ?? ''}
                        onChange={(e) => updateLine(line.key, { batchId: e.target.value || null })}
                        aria-label={t('pos.changeBatch')}
                        title={t('pos.changeBatch')}
                        className="h-8 text-sm"
                        wrapperClassName="w-36"
                      >
                        <option value="">{t('pos.batchAuto')}</option>
                        {line.batches
                          .filter((b) => !sale.blockExpired || !isExpired(b, today))
                          .map((b) => (
                            <option key={b.batch_id} value={b.batch_id}>
                              {[
                                b.batch_no ?? '—',
                                b.expiry_date && formatMonthYear(b.expiry_date, settings.digits),
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </option>
                          ))}
                      </Select>
                      {/* A line that takes stock from two batches shows both, each at its own price. */}
                      {plan?.splits.map((s, i) => {
                        const soon = s.batch.expiry_date
                          ? daysBetween(today, s.batch.expiry_date) <= 7
                          : false;
                        return (
                          <span
                            key={s.batch.batch_id}
                            className={cn(soon ? 'text-warning' : 'text-muted')}
                          >
                            {s.batch.batch_no ?? '—'}
                            {s.batch.expiry_date &&
                              ` · ${formatMonthYear(s.batch.expiry_date, settings.digits)}`}
                            {plan.splits.length > 1 && (
                              <>
                                {' · '}
                                <QtyText
                                  qty={s.qty}
                                  unitsPerPack={s.batch.units_per_pack}
                                  baseUnit={p.base_unit}
                                  packUnit={p.pack_unit}
                                />
                                {' · '}
                                <MoneyText paisa={priced[i]?.gross ?? 0} />
                              </>
                            )}
                          </span>
                        );
                      })}
                      <span className="text-muted">
                        <MoneyText
                          paisa={
                            line.unit === 'pack'
                              ? (plan?.splits[0]?.batch.mrp_per_pack ?? p.mrp_per_pack)
                              : (p.loose_price ??
                                mulDiv(
                                  plan?.splits[0]?.batch.mrp_per_pack ?? p.mrp_per_pack,
                                  1,
                                  p.units_per_pack,
                                ))
                          }
                        />{' '}
                        / {unitLabel(line.unit === 'pack' ? p.pack_unit : p.base_unit)}
                      </span>
                      {/* Sold by money: what the money buys. */}
                      {line.unit === 'money' && qty > 0 && (
                        <span className="font-medium text-ink">
                          ={' '}
                          <QtyText
                            qty={qty}
                            unitsPerPack={p.units_per_pack}
                            baseUnit={p.base_unit}
                            packUnit={p.pack_unit}
                          />
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <input
                      ref={(el) => {
                        if (el) qtyRefs.current.set(line.key, el);
                        else qtyRefs.current.delete(line.key);
                      }}
                      type="text"
                      inputMode="decimal"
                      value={line.count}
                      onChange={(e) => updateLine(line.key, { count: e.target.value })}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          focusSearch();
                        } else if (e.key === 'Tab' && !e.shiftKey && canToggle) {
                          // Tab switches between pack and loose, as the counter staff expect.
                          e.preventDefault();
                          toggleUnit(line);
                        }
                      }}
                      aria-label={t('stock.qty')}
                      className={cn(inputClass, 'w-16 px-2')}
                    />
                    <button
                      type="button"
                      onClick={() => toggleUnit(line)}
                      disabled={!canToggle}
                      title={canToggle ? t('pos.toggleUnit') : undefined}
                      className="h-10 flex-1 rounded-lg border border-line-strong bg-raised px-2 text-sm font-medium disabled:opacity-70"
                    >
                      {line.unit === 'money'
                        ? t('pos.byMoney')
                        : unitLabel(line.unit === 'pack' ? p.pack_unit : p.base_unit)}
                    </button>
                  </div>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={line.discount}
                    onChange={(e) => updateLine(line.key, { discount: e.target.value })}
                    placeholder={digits('0')}
                    aria-label={t('term.discount')}
                    className={cn(
                      inputClass,
                      'px-2',
                      toPaisa(line.discount || '0') === null && 'border-danger',
                    )}
                  />
                  <MoneyText paisa={total} className="text-right font-semibold" />
                  <button
                    type="button"
                    onClick={() => removeLine(line.key)}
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
          {holds.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-2">
              <span className="text-sm text-muted">{t('pos.held')}</span>
              {holds.map((h, i) => (
                <Button key={h.id} variant="outline" onClick={() => void resume(h).catch(report)}>
                  {digits(String(i + 1))}. {h.customer?.name ?? t('term.walkIn')} (
                  {digits(String(h.lines.length))})
                </Button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* ───────── right: customer + totals ───────── */}
      <aside className="flex w-80 shrink-0 flex-col gap-3 overflow-y-auto rounded-xl border border-line bg-surface p-4 shadow-card">
        <div>
          <p className="mb-1 text-sm font-medium text-muted">{t('term.customer')}</p>
          <CustomerPicker value={customer} onChange={setCustomer} inputRef={customerRef} />
        </div>

        <div className="space-y-2 border-t border-line pt-3">
          <div className={row}>
            <span className="text-muted">{t('term.subtotal')}</span>
            <MoneyText paisa={subtotal} />
          </div>
          <div className={row}>
            <label htmlFor="pos-discount" className="text-muted">
              {t('term.discount')}
            </label>
            <input
              id="pos-discount"
              type="text"
              inputMode="decimal"
              value={discount}
              onChange={(e) => setDiscount(e.target.value)}
              placeholder={t('pos.discountHint')}
              className={cn(inputClass, 'w-32', discountPaisa === null && 'border-danger')}
            />
          </div>
          {totals.roundOff !== 0 && (
            <div className={row}>
              <span className="text-muted">{t('pos.round')}</span>
              <MoneyText paisa={totals.roundOff} />
            </div>
          )}
          <div className={cn(row, 'border-t border-line pt-2')}>
            <span className="text-lg font-semibold">{t('term.total')}</span>
            <MoneyText paisa={totals.total} className="text-2xl font-bold" />
          </div>
        </div>

        <div className="space-y-2 border-t border-line pt-3">
          <div className={row}>
            <label htmlFor="pos-paid" className="text-muted">
              {t('term.paid')}
            </label>
            <input
              id="pos-paid"
              type="text"
              inputMode="decimal"
              value={paid ?? paisaToInput(totals.total, settings.digits)}
              onChange={(e) => {
                setPaid(e.target.value);
                setPaidAtTotal(totals.total);
              }}
              onFocus={(e) => e.target.select()}
              className={cn(
                inputClass,
                'w-32 text-lg font-semibold',
                paidPaisa === null && 'border-danger',
              )}
            />
          </div>
          {paidStale && (
            <p role="alert" className="rounded-lg bg-warning/10 px-3 py-2 text-sm text-warning">
              {t('pos.paidStale')}{' '}
              <button
                type="button"
                className="font-medium underline"
                onClick={() => {
                  setPaid(null);
                  setPaidAtTotal(null);
                }}
              >
                {t('pos.paidFollowTotal')}
              </button>
            </p>
          )}
          {change > 0 && (
            <div className={row}>
              <span className="text-muted">{t('pos.change')}</span>
              <MoneyText paisa={change} className="font-medium text-success" />
            </div>
          )}
          <div className={row}>
            <span className="text-muted">{t('term.due')}</span>
            <MoneyText
              paisa={due}
              className={cn('text-lg font-semibold', due > 0 && 'text-danger')}
            />
          </div>
          {due > 0 && !customer && (
            <p role="alert" className="text-sm text-danger">
              {t('errors.walkInNoDue')}
            </p>
          )}
          {overLimit && customer?.credit_limit != null && (
            <p role="alert" className="text-sm text-warning">
              {t('pos.overLimit')} <MoneyText paisa={customer.credit_limit} />
            </p>
          )}
          {due > 0 && customer && (
            <div className={row}>
              <label htmlFor="pos-promise" className="text-muted">
                {t('term.promiseDate')}
              </label>
              <DatePicker
                id="pos-promise"
                min={today}
                value={promiseDate}
                onChange={setPromiseDate}
                clearable
                className="w-44"
              />
            </div>
          )}
          <div role="group" aria-label={t('term.payment')} className="grid grid-cols-4 gap-2 pt-1">
            {METHODS.map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={method === m}
                onClick={() => setMethod(m)}
                className={cn(
                  'h-10 rounded-lg border text-sm transition-colors',
                  method === m
                    ? 'border-primary bg-primary font-medium text-primary-fg'
                    : 'border-line-strong bg-surface hover:bg-raised',
                )}
              >
                {t(`payMethod.${m}`)}
              </button>
            ))}
          </div>
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={t('common.note')}
            aria-label={t('common.note')}
            className="h-10 w-full rounded-lg border border-line-strong bg-surface px-3 placeholder:text-subtle"
          />
        </div>

        <div className="mt-auto grid grid-cols-2 gap-2 border-t border-line pt-3">
          <Button
            className="col-span-2 h-11 text-lg"
            disabled={saving}
            title={t('pos.shortcuts')}
            onClick={() => void save(false)}
          >
            <Save className="size-5" aria-hidden />
            {t('common.save')}
          </Button>
          <Button
            variant="outline"
            className="col-span-2"
            disabled={saving}
            onClick={() => void save(true)}
          >
            <Printer className="size-5" aria-hidden />
            {t('pos.saveAndPrint')}
          </Button>
          <Button variant="outline" onClick={hold} disabled={lines.length === 0}>
            <PauseCircle className="size-5" aria-hidden />
            {t('term.hold')}
          </Button>
          <Button
            variant="outline"
            onClick={() => setConfirmClear(true)}
            disabled={lines.length === 0}
          >
            {t('pos.clear')}
          </Button>
        </div>
      </aside>

      <ConfirmDialog
        open={!!confirmOversell}
        onOpenChange={(open) => !open && setConfirmOversell(null)}
        title={t('pos.oversellTitle')}
        description={t('pos.oversellBody', {
          names: oversold.map((c) => c.line.product.name).join(', '),
        })}
        confirmLabel={t('pos.oversellConfirm')}
        onConfirm={() => {
          const print = confirmOversell?.print ?? false;
          setConfirmOversell(null);
          void save(print, true);
        }}
      />
      <ConfirmDialog
        open={!!confirmPaid}
        onOpenChange={(open) => !open && setConfirmPaid(null)}
        title={t('pos.paidCheckTitle')}
        description={t('pos.paidCheckBody', {
          total: formatTaka(totals.total, settings.digits),
          paid: formatTaka(paidPaisa ?? 0, settings.digits),
          due: formatTaka(due, settings.digits),
        })}
        confirmLabel={t('purchases.saveAnyway')}
        cancelLabel={t('purchases.goBack')}
        onConfirm={() => {
          const print = confirmPaid?.print ?? false;
          setConfirmPaid(null);
          // The amounts have been looked at for this total: do not ask again.
          setPaidAtTotal(totals.total);
          void save(print, false, true);
        }}
      />
      <ConfirmDialog
        open={confirmClear}
        onOpenChange={setConfirmClear}
        title={t('pos.clearTitle')}
        description={t('pos.clearBody')}
        confirmLabel={t('pos.clear')}
        danger
        onConfirm={reset}
      />
      {guard.dialog}
      {printId && <MemoPrint saleId={printId} onDone={() => setPrintId(null)} />}
    </div>
  );
}
