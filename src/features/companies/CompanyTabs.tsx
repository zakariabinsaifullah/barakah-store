import { useQuery } from '@tanstack/react-query';
import { openUrl } from '@tauri-apps/plugin-opener';
import {
  ClipboardCopy,
  HandCoins,
  MessageCircle,
  PackageCheck,
  Plus,
  Printer,
  Truck,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { useApp } from '@/app/appContext';
import { PrintJob } from '@/app/print';
import { useSettings } from '@/app/settingsContext';
import { useSave } from '@/app/useSave';
import { useShop } from '@/app/useShopData';
import { EmptyState } from '@/components/EmptyState';
import { Button } from '@/components/ui/button';
import { FormActions, FormDialog } from '@/components/ui/dialog';
import { SelectField, TextField } from '@/components/ui/field';
import { DateText, MoneyText, QtyText } from '@/components/values';
import { VirtualTable } from '@/components/VirtualTable';
import { type CompanyListRow, getCompany, listSrs } from '@/db/repos/companiesRepo';
import {
  addOpeningPayable,
  getOrderList,
  getSupplierStatement,
  listPurchases,
  type OrderRow,
  payCompany,
  receiveFromCompany,
} from '@/db/repos/purchasesRepo';
import type { PaymentMethod, SrRow } from '@/db/schema';
import { dhakaDateOf, formatDate, todayDhaka } from '@/domain/dates';
import { parseIntLoose, withDigits } from '@/domain/digits';
import { paisaToInput, toPaisa } from '@/domain/money';
import { whatsappLink } from '@/domain/phone';
import { cn } from '@/lib/cn';
import type { PurchaseStart } from '../purchases/PurchaseFormPage';
import { usePurchaseColumns } from '../purchases/PurchasePages';
import { useUnitLabel } from '../products/units';
import { settleAgent } from '@/db/repos/mfsRepo';

const card = 'overflow-hidden rounded-xl border border-line bg-surface shadow-card';
const th = 'px-4 py-2 text-left text-sm font-medium text-muted first:pl-6 last:pr-6';
const td = 'px-4 py-2.5 first:pl-6 last:pr-6';
const METHODS: PaymentMethod[] = ['cash', 'bkash', 'nagad', 'rocket'];

// ───────── কেনা ─────────

export function PurchasesTab({ company }: { company: CompanyListRow }) {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const navigate = useNavigate();
  const columns = usePurchaseColumns(false);
  const { data: rows = [] } = useQuery({
    queryKey: ['purchases', 'company', company.id],
    queryFn: () => listPurchases(ctx.db, { companyId: company.id }),
  });
  const start: PurchaseStart = { companyId: company.id };
  return (
    <div className="flex min-h-96 flex-1 flex-col">
      <div className="mb-3 flex justify-end">
        <Button onClick={() => navigate('/purchases/new', { state: start })}>
          <Plus className="size-5" aria-hidden />
          {t('nav.purchasesNew')}
        </Button>
      </div>
      <VirtualTable
        rows={rows}
        columns={columns}
        getKey={(p) => p.id}
        onRowClick={(p) => navigate(`/purchases/${p.id}`)}
        empty={
          <EmptyState icon={Truck} title={t('purchases.empty')} help={t('purchases.emptyHelp')} />
        }
      />
    </div>
  );
}

// ───────── লেনদেন ─────────

function MoneyForm({
  mode,
  company,
  onClose,
}: {
  /** pay = the shop pays; receive = the company gives money back; opening = earlier payable. */
  mode: 'pay' | 'opening' | 'receive';
  company: CompanyListRow;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { settings } = useSettings();
  const { save, saving } = useSave();
  const [amount, setAmount] = useState(
    mode === 'pay' && company.balance > 0
      ? paisaToInput(company.balance, settings.digits)
      : mode === 'receive' && company.balance < 0
        ? paisaToInput(-company.balance, settings.digits)
        : '',
  );
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [note, setNote] = useState('');
  const [srId, setSrId] = useState('');
  const { data: srList = [] } = useQuery({
    queryKey: ['srs', company.id],
    queryFn: () => listSrs(ctx.db, company.id),
    enabled: mode !== 'opening',
  });
  const paisa = toPaisa(amount);
  const bad = paisa === null || paisa <= 0;
  // The ledger has no SR column: who took the money is written into the note.
  const sr = srList.find((x) => x.id === srId);
  const fullNote = [sr && `${t('term.sr')}: ${sr.name}`, note.trim()].filter(Boolean).join(' · ');

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (bad) return;
        void save(
          () =>
            // A mobile-banking distributor is settled from the mobile-banking drawer.
            company.mfs_provider && mode !== 'opening'
              ? settleAgent(ctx, {
                  companyId: company.id,
                  srId,
                  amount: paisa,
                  direction: mode === 'pay' ? 'pay' : 'receive',
                  note,
                })
              : mode === 'pay'
                ? payCompany(ctx, { companyId: company.id, amount: paisa, method, note: fullNote })
                : mode === 'receive'
                  ? receiveFromCompany(ctx, {
                      companyId: company.id,
                      amount: paisa,
                      method,
                      note: fullNote,
                    })
                  : addOpeningPayable(ctx, company.id, paisa),
          mode === 'pay'
            ? 'payable.paid'
            : mode === 'receive'
              ? 'payable.received'
              : 'common.saved',
        ).then((ok) => ok && onClose());
      }}
    >
      {mode === 'opening' && <p className="mb-4 text-muted">{t('payable.openingHelp')}</p>}
      {mode !== 'opening' && (
        <p className="mb-4 flex items-center justify-between rounded-lg bg-raised px-4 py-3">
          <span className="text-muted">
            {t(company.balance < 0 ? 'payable.theyOwe' : 'term.payable')}
          </span>
          <MoneyText
            paisa={Math.abs(company.balance)}
            className={cn(
              'text-xl font-semibold',
              company.balance > 0 ? 'text-danger' : company.balance < 0 && 'text-success',
            )}
          />
        </p>
      )}
      <div className="grid grid-cols-2 gap-4">
        <TextField
          label={t('ledger.amount')}
          required
          autoFocus
          inputMode="decimal"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          onFocus={(e) => e.target.select()}
          error={amount && bad ? 'errors.badAmount' : undefined}
        />
        {mode !== 'opening' && (
          <>
            <SelectField
              label={t('term.payment')}
              disabled={!!company.mfs_provider}
              value={company.mfs_provider ? 'mfs_cash' : method}
              onChange={(e) => setMethod(e.target.value as PaymentMethod)}
            >
              {company.mfs_provider && <option value="mfs_cash">{t('payMethod.mfs_cash')}</option>}
              {METHODS.map((m) => (
                <option key={m} value={m}>
                  {t(`payMethod.${m}`)}
                </option>
              ))}
            </SelectField>
            {srList.length > 0 && (
              <SelectField
                className="col-span-2"
                label={t(mode === 'receive' ? 'payable.takenFrom' : 'payable.givenTo')}
                value={srId}
                onChange={(e) => setSrId(e.target.value)}
              >
                <option value="">—</option>
                {srList
                  .filter((x) => x.is_active)
                  .map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
              </SelectField>
            )}
            <TextField
              className="col-span-2"
              label={t('common.note')}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </>
        )}
      </div>
      <FormActions>
        <Button variant="outline" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" disabled={saving || bad}>
          {t(
            mode === 'pay' ? 'payable.pay' : mode === 'receive' ? 'payable.receive' : 'common.save',
          )}
        </Button>
      </FormActions>
    </form>
  );
}

export function LedgerTab({ company }: { company: CompanyListRow }) {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const [dialog, setDialog] = useState<'pay' | 'opening' | 'receive' | null>(null);
  const { data: statement = [] } = useQuery({
    queryKey: ['company', company.id, 'statement'],
    queryFn: () => getSupplierStatement(ctx.db, company.id),
  });

  return (
    <div>
      <section className={cn(card, 'flex flex-wrap items-center gap-6 p-6')}>
        <div className="min-w-52 flex-1">
          <p className="text-sm text-muted">
            {t(company.balance < 0 ? 'payable.theyOwe' : 'term.payable')}
          </p>
          <MoneyText
            paisa={Math.abs(company.balance)}
            className={cn(
              'text-4xl font-bold',
              company.balance > 0 ? 'text-danger' : company.balance < 0 && 'text-success',
            )}
          />
        </div>
        <Button variant="outline" onClick={() => setDialog('opening')}>
          {t('payable.addOpening')}
        </Button>
        {company.balance < 0 ? (
          <Button className="h-12 px-6 text-lg" onClick={() => setDialog('receive')}>
            <HandCoins className="size-5" aria-hidden />
            {t('payable.receive')}
          </Button>
        ) : (
          <Button className="h-12 px-6 text-lg" onClick={() => setDialog('pay')}>
            <HandCoins className="size-5" aria-hidden />
            {t('payable.pay')}
          </Button>
        )}
      </section>

      <section className={cn(card, 'mt-5')}>
        {statement.length === 0 ? (
          <p className="px-6 py-4 text-muted">{t('ledger.emptyStatement')}</p>
        ) : (
          <table className="w-full">
            <thead>
              <tr className="border-b border-line bg-raised">
                <th className={th}>{t('common.date')}</th>
                <th className={th}>{t('ledger.what')}</th>
                <th className={th}>{t('common.note')}</th>
                <th className={cn(th, 'text-right')}>{t('payable.added')}</th>
                <th className={cn(th, 'text-right')}>{t('payable.reduced')}</th>
                <th className={cn(th, 'text-right')}>{t('term.payable')}</th>
              </tr>
            </thead>
            <tbody>
              {[...statement].reverse().map((row) => (
                <tr key={row.id} className="border-b border-line last:border-b-0">
                  <td className={td}>
                    <DateText date={dhakaDateOf(row.entry_at)} />
                  </td>
                  <td className={td}>
                    {t(
                      row.ref_type === 'recharge_txn'
                        ? `supplierType.recharge_${row.entry_type}`
                        : row.ref_type === 'mfs_txn' && row.entry_type !== 'payment'
                          ? `supplierType.mfs_${row.entry_type}`
                          : row.entry_type === 'payment' && row.amount > 0
                            ? 'supplierType.refund'
                            : `supplierType.${row.entry_type}`,
                    )}
                    {row.ref_type === 'purchase' && row.ref_id && (
                      <Link
                        to={`/purchases/${row.ref_id}`}
                        className="ml-2 text-accent hover:underline"
                      >
                        {row.supplier_invoice_no ?? t('purchases.open')}
                      </Link>
                    )}
                    {row.method && (
                      <span className="ml-2 text-sm text-muted">
                        {t(`payMethod.${row.method}`, { defaultValue: row.method })}
                      </span>
                    )}
                  </td>
                  <td className={cn(td, 'text-muted')}>{row.note ?? ''}</td>
                  <td className={cn(td, 'text-right')}>
                    {row.amount > 0 && <MoneyText paisa={row.amount} className="text-danger" />}
                  </td>
                  <td className={cn(td, 'text-right')}>
                    {row.amount < 0 && <MoneyText paisa={-row.amount} className="text-success" />}
                  </td>
                  <td className={cn(td, 'text-right font-medium')}>
                    <MoneyText paisa={row.balance} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <FormDialog
        open={!!dialog}
        onOpenChange={(o) => !o && setDialog(null)}
        title={t(
          dialog === 'opening'
            ? 'payable.addOpening'
            : dialog === 'receive'
              ? 'payable.receive'
              : 'payable.pay',
        )}
        description={company.name}
      >
        {dialog && <MoneyForm mode={dialog} company={company} onClose={() => setDialog(null)} />}
      </FormDialog>
    </div>
  );
}

// ───────── অর্ডার লিস্ট ─────────

export function OrderTab({ company, srs }: { company: CompanyListRow; srs: SrRow[] }) {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { settings } = useSettings();
  const shop = useShop();
  const unitLabel = useUnitLabel();
  const navigate = useNavigate();
  const [packs, setPacks] = useState<Record<string, string>>({});
  const [printing, setPrinting] = useState(false);
  const digits = (s: string) => withDigits(s, settings.digits);

  const { data: rows = [] } = useQuery({
    queryKey: ['order-list', company.id],
    queryFn: () => getOrderList(ctx.db, company.id),
  });
  // Fill the boxes with the suggested number of packs (only those not typed in yet).
  useEffect(() => {
    setPacks((old) => {
      const next = { ...old };
      for (const r of rows) {
        if (next[r.product_id] === undefined) {
          next[r.product_id] = String(Math.ceil(r.suggested_qty / r.units_per_pack));
        }
      }
      return next;
    });
  }, [rows]);

  const unitOf = (r: OrderRow) =>
    unitLabel(r.units_per_pack > 1 && r.pack_unit ? r.pack_unit : r.base_unit);
  const order = rows
    .map((r) => ({ row: r, packs: parseIntLoose(packs[r.product_id] ?? '') ?? 0 }))
    .filter((o) => o.packs > 0);
  const text = [
    `${t('term.orderList')} — ${shop.name}`,
    `${company.name} · ${formatDate(todayDhaka(), settings.language, settings.digits)}`,
    '',
    ...order.map(
      (o, i) =>
        `${digits(String(i + 1))}. ${o.row.name}${o.row.strength ? ` ${o.row.strength}` : ''} — ${digits(String(o.packs))} ${unitOf(o.row)}`,
    ),
  ].join('\n');

  const sr = srs.find((s) => s.is_active && s.phone);
  const copy = () => {
    navigator.clipboard
      .writeText(text)
      .then(() => toast.success(t('order.copied')))
      .catch(() => toast.error(t('common.saveFailed')));
  };
  const whatsapp = () => {
    const url = sr?.phone ? whatsappLink(sr.phone, text) : null;
    if (url) openUrl(url).catch(() => toast.error(t('ledger.openFailed')));
  };
  const start: PurchaseStart = {
    companyId: company.id,
    lines: order.map((o) => ({ productId: o.row.product_id, qty: o.packs * o.row.units_per_pack })),
  };

  if (rows.length === 0) {
    return (
      <section className={card}>
        <EmptyState icon={PackageCheck} title={t('order.empty')} help={t('order.emptyHelp')} />
      </section>
    );
  }
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <p className="flex-1 text-muted">{t('order.help')}</p>
        <Button variant="outline" disabled={order.length === 0} onClick={copy}>
          <ClipboardCopy className="size-5" aria-hidden />
          {t('order.copy')}
        </Button>
        <Button
          variant="outline"
          disabled={order.length === 0 || !sr}
          title={sr ? sr.name : t('order.noSrPhone')}
          onClick={whatsapp}
        >
          <MessageCircle className="size-5" aria-hidden />
          {t('order.whatsapp')}
        </Button>
        <Button variant="outline" disabled={order.length === 0} onClick={() => setPrinting(true)}>
          <Printer className="size-5" aria-hidden />
          {t('common.print')}
        </Button>
        <Button
          disabled={order.length === 0}
          onClick={() => navigate('/purchases/new', { state: start })}
        >
          <Truck className="size-5" aria-hidden />
          {t('order.startPurchase')}
        </Button>
      </div>
      <section className={card}>
        <table className="w-full">
          <thead>
            <tr className="border-b border-line bg-raised">
              <th className={th}>{t('term.products')}</th>
              <th className={cn(th, 'text-right')}>{t('term.stock')}</th>
              <th className={cn(th, 'text-right')}>{t('term.reorderLevel')}</th>
              <th className={cn(th, 'w-48 text-right')}>{t('order.qty')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const qty = {
                unitsPerPack: r.units_per_pack,
                baseUnit: r.base_unit,
                packUnit: r.pack_unit,
              };
              return (
                <tr key={r.product_id} className="border-b border-line last:border-b-0">
                  <td className={td}>
                    <Link to={`/${r.kind}/${r.product_id}`} className="font-medium hover:underline">
                      {r.name}
                    </Link>
                    {r.strength && <span className="ml-2 text-muted">{r.strength}</span>}
                  </td>
                  <td
                    className={cn(
                      td,
                      'text-right',
                      r.stock_qty <= 0 ? 'text-danger' : 'text-warning',
                    )}
                  >
                    <QtyText qty={r.stock_qty} {...qty} />
                  </td>
                  <td className={cn(td, 'text-right text-muted')}>
                    {r.reorder_level > 0 ? <QtyText qty={r.reorder_level} {...qty} /> : '—'}
                  </td>
                  <td className={td}>
                    <div className="flex items-center justify-end gap-2">
                      <input
                        type="text"
                        inputMode="numeric"
                        value={packs[r.product_id] ?? ''}
                        onChange={(e) =>
                          setPacks((p) => ({ ...p, [r.product_id]: e.target.value }))
                        }
                        aria-label={t('order.qty')}
                        className="h-10 w-20 rounded-lg border border-line-strong bg-surface px-2 text-right"
                      />
                      <span className="w-14 text-sm text-muted">{unitOf(r)}</span>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
      {printing && (
        <PrintJob size="a5" ready onDone={() => setPrinting(false)}>
          <pre style={{ fontFamily: 'inherit', whiteSpace: 'pre-wrap', lineHeight: 1.7 }}>
            {text}
          </pre>
        </PrintJob>
      )}
    </div>
  );
}

/**
 * "টাকা পরিশোধ" from anywhere: the company list, the company page header, a purchase.
 * Loads the company's current balance itself.
 */
export function PayCompanyDialog({
  companyId,
  open,
  onOpenChange,
}: {
  companyId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { data: company } = useQuery({
    queryKey: ['company', companyId],
    queryFn: () => (companyId ? getCompany(ctx.db, companyId) : null),
    enabled: open && !!companyId,
  });
  // When the company owes the shop, the dialog takes money in instead of paying out.
  const receive = (company?.balance ?? 0) < 0;
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t(receive ? 'payable.receive' : 'payable.pay')}
      description={company?.name}
    >
      {open && company && (
        <MoneyForm
          mode={receive ? 'receive' : 'pay'}
          company={company}
          onClose={() => onOpenChange(false)}
        />
      )}
    </FormDialog>
  );
}
