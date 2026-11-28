import { useQuery } from '@tanstack/react-query';
import { Ban, Copy, Printer, Undo2 } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useApp } from '@/app/appContext';
import { useSettings } from '@/app/settingsContext';
import { useSave } from '@/app/useSave';
import { PageHeader } from '@/components/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { FormActions, FormDialog } from '@/components/ui/dialog';
import { SelectField, TextField } from '@/components/ui/field';
import { DateText, MoneyText, QtyText } from '@/components/values';
import { getCustomer } from '@/db/repos/customersRepo';
import {
  getSale,
  type RefundMode,
  returnSaleItems,
  returnValue,
  type SaleDetail,
  splitRefund,
  voidSale,
} from '@/db/repos/salesRepo';
import { dhakaDateOf, formatMonthYear } from '@/domain/dates';
import { parseIntLoose, withDigits } from '@/domain/digits';
import { mulDiv } from '@/domain/money';
import { cn } from '@/lib/cn';
import { MemoPrint } from './Memo';

/** Value of everything already taken back from this sale. */
export function returnedSoFar(detail: SaleDetail): number {
  return detail.items.reduce((s, i) => s + returnValue(detail.sale, i, i.returned_qty), 0);
}

const th = 'px-4 py-2 text-left text-sm font-medium text-muted first:pl-6 last:pr-6';
const td = 'px-4 py-2.5 first:pl-6 last:pr-6';

function VoidDialog({ detail, onClose }: { detail: SaleDetail; onClose: () => void }) {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { save, saving } = useSave();
  const [reason, setReason] = useState('');
  // Second layer: the word has to be typed before the sale can be cancelled.
  const [typed, setTyped] = useState('');
  const matches = ['DELETE', 'ডিলিট'].includes(typed.trim().toUpperCase());
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!matches) return;
        void save(() => voidSale(ctx, detail.sale.id, reason), 'sales.voided').then(
          (ok) => ok && onClose(),
        );
      }}
    >
      <p className="mb-4 text-muted">{t('sales.voidBody')}</p>
      <TextField
        label={t('sales.voidReason')}
        autoFocus
        value={reason}
        onChange={(e) => setReason(e.target.value)}
      />
      <TextField
        className="mt-4"
        label={t('delete.typeLabel')}
        hint={t('delete.typeHelp')}
        value={typed}
        onChange={(e) => setTyped(e.target.value)}
        placeholder="DELETE"
        spellCheck={false}
      />
      <FormActions>
        <Button variant="outline" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" variant="danger" disabled={saving || !matches}>
          {t('sales.voidConfirm')}
        </Button>
      </FormActions>
    </form>
  );
}

function ReturnDialog({ detail, onClose }: { detail: SaleDetail; onClose: () => void }) {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { save, saving } = useSave();
  const hasCustomer = !!detail.sale.customer_id;
  const [refund, setRefund] = useState<RefundMode>(hasCustomer ? 'auto' : 'cash');
  // What the customer owes right now decides how much comes off the due and how much is cash.
  const { data: customer } = useQuery({
    queryKey: ['customer', detail.sale.customer_id],
    queryFn: () => (detail.sale.customer_id ? getCustomer(ctx.db, detail.sale.customer_id) : null),
    enabled: hasCustomer,
  });
  const [qty, setQty] = useState<Record<string, string>>({});

  const lines = detail.items.map((item) => {
    const text = qty[item.id] ?? '';
    const n = text.trim() ? parseIntLoose(text) : 0;
    const left = item.qty - item.returned_qty;
    return { item, left, n, bad: n === null || n > left };
  });
  const anyBad = lines.some((l) => l.bad);
  const value = anyBad
    ? 0
    : lines.reduce((s, l) => s + returnValue(detail.sale, l.item, l.n ?? 0), 0);
  const nothing = lines.every((l) => !l.n);
  const split = splitRefund(value, hasCustomer ? refund : 'cash', customer?.balance ?? 0);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (anyBad || nothing) return;
        void save(
          () =>
            returnSaleItems(
              ctx,
              detail.sale.id,
              lines.map((l) => ({ saleItemId: l.item.id, qty: l.n ?? 0 })),
              refund,
            ),
          'sales.returned',
        ).then((ok) => ok && onClose());
      }}
    >
      <p className="mb-3 text-muted">{t('sales.returnBody')}</p>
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
      <div className="mt-4 grid grid-cols-2 items-start gap-4">
        <SelectField
          label={t('sales.refundHow')}
          value={hasCustomer ? refund : 'cash'}
          onChange={(e) => setRefund(e.target.value as RefundMode)}
        >
          {hasCustomer && <option value="auto">{t('sales.refundAuto')}</option>}
          <option value="cash">{t('sales.refundCash')}</option>
          {hasCustomer && <option value="credit">{t('sales.refundCredit')}</option>}
        </SelectField>
        {/* The adjustment, spelled out before saving. */}
        <dl className="space-y-1 rounded-lg bg-raised px-4 py-3">
          <div className="flex justify-between gap-3">
            <dt className="text-muted">{t('sales.refundValue')}</dt>
            <dd>
              <MoneyText paisa={value} className="text-lg font-semibold" />
            </dd>
          </div>
          {hasCustomer && (
            <div className="flex justify-between gap-3">
              <dt className="text-muted">{t('sales.offDue')}</dt>
              <dd>
                <MoneyText paisa={split.credit} />
              </dd>
            </div>
          )}
          <div className="flex justify-between gap-3">
            <dt className="text-muted">{t('sales.cashBack')}</dt>
            <dd>
              <MoneyText
                paisa={split.cash}
                className={split.cash > 0 ? 'font-semibold text-danger' : ''}
              />
            </dd>
          </div>
          <div className="flex justify-between gap-3 border-t border-line pt-1">
            <dt className="font-medium">{t('sales.newTotal')}</dt>
            <dd>
              <MoneyText
                paisa={detail.sale.total - returnedSoFar(detail) - value}
                className="font-semibold"
              />
            </dd>
          </div>
        </dl>
      </div>
      <FormActions>
        <Button variant="outline" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" disabled={saving || anyBad || nothing}>
          {t('term.customerReturn')}
        </Button>
      </FormActions>
    </form>
  );
}

export function SaleDetailPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { settings } = useSettings();
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<'void' | 'return' | null>(null);
  const [printing, setPrinting] = useState(false);

  const { data: detail, isPending } = useQuery({
    queryKey: ['sale', id],
    queryFn: () => getSale(ctx.db, id),
  });
  if (isPending) return null;
  if (!detail) return <PageHeader title={t('errors.notFound')} backTo="/sales/list" />;

  const { sale, items } = detail;
  const done = sale.status === 'completed';
  const digits = (s: string) => withDigits(s, settings.digits);
  const anyReturned = items.some((i) => i.returned_qty > 0);
  const canReturn = done && items.some((i) => i.returned_qty < i.qty);
  const returned = returnedSoFar(detail);
  const returnedCost = items.reduce((n, i) => n + mulDiv(i.cost_total, i.returned_qty, i.qty), 0);
  const profit =
    items.reduce((n, i) => n + i.line_total - i.cost_total, 0) -
    sale.discount -
    (returned - returnedCost);

  const totals: [string, ReactNode][] = [
    ...(returned > 0
      ? ([
          [
            t('sales.originalTotal'),
            <MoneyText key="t" paisa={sale.total} className="text-muted" />,
          ],
          [
            t('sales.returnedValue'),
            <MoneyText key="r" paisa={-returned} className="text-warning" />,
          ],
          [
            t('sales.netTotal'),
            <MoneyText key="n" paisa={sale.total - returned} className="text-xl font-semibold" />,
          ],
        ] as [string, ReactNode][])
      : ([
          [t('term.subtotal'), <MoneyText key="s" paisa={sale.subtotal} />],
          [t('term.discount'), <MoneyText key="d" paisa={sale.discount} />],
          [
            t('term.total'),
            <MoneyText key="t" paisa={sale.total} className="text-xl font-semibold" />,
          ],
        ] as [string, ReactNode][])),
    [t('term.paid'), <MoneyText key="p" paisa={sale.paid} />],
    // After a return the memo is settled against what the customer paid for it.
    sale.paid > sale.total - returned
      ? [
          t('sales.settleOver'),
          <MoneyText
            key="u"
            paisa={sale.paid - (sale.total - returned)}
            className="font-semibold text-warning"
          />,
        ]
      : [
          t('sales.settleDue'),
          <MoneyText
            key="u"
            paisa={sale.total - returned - sale.paid}
            className={sale.total - returned - sale.paid > 0 ? 'font-semibold text-danger' : ''}
          />,
        ],
    [t('term.profit'), <MoneyText key="f" paisa={profit} className="text-success" />],
  ];

  return (
    <div className="pb-6">
      <PageHeader
        backTo="/sales/list"
        title={
          <>
            {t('term.memo')} {digits(sale.invoice_no)}
            {!done && (
              <Badge tone="danger" className="ml-3 align-middle">
                {t('sales.statusVoid')}
              </Badge>
            )}
          </>
        }
        subtitle={
          <>
            <DateText date={dhakaDateOf(sale.sold_at)} /> · {digits(sale.sold_at.slice(11, 16))} ·{' '}
            {sale.customer_id ? (
              <Link to={`/customers/${sale.customer_id}`} className="underline">
                {sale.customer_name}
              </Link>
            ) : (
              t('term.walkIn')
            )}{' '}
            · {t(`payMethod.${sale.payment_method}`)}
            {sale.void_reason && ` · ${sale.void_reason}`}
            {sale.note && ` · ${sale.note}`}
          </>
        }
        actions={
          <>
            {done && !anyReturned && (
              <Button variant="outline" className="text-danger" onClick={() => setDialog('void')}>
                <Ban className="size-4" aria-hidden />
                {t('term.void')}
              </Button>
            )}
            {canReturn && (
              <Button variant="outline" onClick={() => setDialog('return')}>
                <Undo2 className="size-4" aria-hidden />
                {t('term.customerReturn')}
              </Button>
            )}
            <Button
              variant="outline"
              onClick={() => navigate('/sales/new', { state: { copyFrom: sale.id } })}
            >
              <Copy className="size-4" aria-hidden />
              {t('sales.copy')}
            </Button>
            <Button onClick={() => setPrinting(true)}>
              <Printer className="size-5" aria-hidden />
              {t('sales.printMemo')}
            </Button>
          </>
        }
      />

      <section className="grid grid-cols-6 gap-px overflow-hidden rounded-xl border border-line bg-line shadow-card">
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
              <th className={cn(th, 'text-right')}>{t('sales.returnedQty')}</th>
              <th className={cn(th, 'text-right')}>{t('term.discount')}</th>
              <th className={cn(th, 'text-right')}>{t('term.total')}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.id} className="border-b border-line last:border-b-0">
                <td className={td}>
                  <Link to={`/medicine/${item.product_id}`} className="font-medium hover:underline">
                    {item.product_name}
                  </Link>
                  {item.strength && <span className="ml-2 text-muted">{item.strength}</span>}
                </td>
                <td className={cn(td, 'text-muted')}>
                  {item.batch_no ?? '—'}
                  {item.expiry_date && ` · ${formatMonthYear(item.expiry_date, settings.digits)}`}
                </td>
                <td className={cn(td, 'text-right')}>
                  <QtyText
                    qty={item.qty}
                    unitsPerPack={item.units_per_pack}
                    baseUnit={item.base_unit}
                    packUnit={item.pack_unit}
                  />
                </td>
                <td className={cn(td, 'text-right')}>
                  {item.returned_qty > 0 ? (
                    <QtyText
                      qty={item.returned_qty}
                      unitsPerPack={item.units_per_pack}
                      baseUnit={item.base_unit}
                      packUnit={item.pack_unit}
                      className="text-warning"
                    />
                  ) : (
                    <span className="text-subtle">—</span>
                  )}
                </td>
                <td className={cn(td, 'text-right')}>
                  {item.line_discount > 0 ? (
                    <MoneyText paisa={item.line_discount} />
                  ) : (
                    <span className="text-subtle">—</span>
                  )}
                </td>
                <td className={cn(td, 'text-right font-medium')}>
                  <MoneyText paisa={item.line_total} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <FormDialog
        open={dialog === 'void'}
        onOpenChange={(open) => !open && setDialog(null)}
        title={t('sales.voidTitle', { invoice: digits(sale.invoice_no) })}
      >
        {dialog === 'void' && <VoidDialog detail={detail} onClose={() => setDialog(null)} />}
      </FormDialog>
      <FormDialog
        open={dialog === 'return'}
        onOpenChange={(open) => !open && setDialog(null)}
        title={t('term.customerReturn')}
        wide
      >
        {dialog === 'return' && <ReturnDialog detail={detail} onClose={() => setDialog(null)} />}
      </FormDialog>
      {printing && <MemoPrint saleId={sale.id} onDone={() => setPrinting(false)} />}
    </div>
  );
}
