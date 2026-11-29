import { useQuery } from '@tanstack/react-query';
import { openUrl } from '@tauri-apps/plugin-opener';
import { CalendarClock, HandCoins, MessageCircle, Pencil, Phone, Star, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { useApp } from '@/app/appContext';
import { useSettings } from '@/app/settingsContext';
import { useSaleSettings, useShop } from '@/app/useShopData';
import { useSave } from '@/app/useSave';
import { PageHeader } from '@/components/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DateField } from '@/components/ui/date-picker';
import { FormActions, FormDialog } from '@/components/ui/dialog';
import { SelectField, TextField } from '@/components/ui/field';
import { DateText, MoneyText } from '@/components/values';
import { fillWhatsappTemplate } from '@/config/settings';
import { type CustomerListRow, getCustomer } from '@/db/repos/customersRepo';
import { getStatement, listPromises, receivePayment, setPromise } from '@/db/repos/ledgerRepo';
import type { PaymentMethod } from '@/db/schema';
import { dhakaDateOf, todayDhaka } from '@/domain/dates';
import { withDigits } from '@/domain/digits';
import { formatTaka, paisaToInput, toPaisa } from '@/domain/money';
import { telLink, whatsappLink } from '@/domain/phone';
import { cn } from '@/lib/cn';
import { CustomerFormDialog } from './CustomerForm';
import { PhoneQr } from '@/components/PhoneQr';
import { CustomerMfsSection } from '@/features/mfs/MfsExtras';
import { DeleteDialog } from '@/components/DeleteDialog';
import { deleteCustomer } from '@/db/repos/deleteRepo';
import { CustomerRechargeSection } from '@/features/recharge/RechargeExtras';

const METHODS: PaymentMethod[] = ['cash', 'bkash', 'nagad', 'rocket'];
const th = 'px-4 py-2 text-left text-sm font-medium text-muted first:pl-6 last:pr-6';
const td = 'px-4 py-2.5 first:pl-6 last:pr-6';

function PaymentForm({ customer, onClose }: { customer: CustomerListRow; onClose: () => void }) {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { settings } = useSettings();
  const { save, saving } = useSave();
  const [amount, setAmount] = useState(
    customer.balance > 0 ? paisaToInput(customer.balance, settings.digits) : '',
  );
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [note, setNote] = useState('');
  const paisa = toPaisa(amount);
  const bad = paisa === null || paisa <= 0;
  const after = customer.balance - (paisa ?? 0);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (bad) return;
        void save(
          () =>
            receivePayment(
              ctx,
              { customerId: customer.id, amount: paisa, method, note },
              todayDhaka(),
            ),
          'ledger.paymentSaved',
        ).then((ok) => ok && onClose());
      }}
    >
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
        <SelectField
          label={t('term.payment')}
          value={method}
          onChange={(e) => setMethod(e.target.value as PaymentMethod)}
        >
          {METHODS.map((m) => (
            <option key={m} value={m}>
              {t(`payMethod.${m}`)}
            </option>
          ))}
        </SelectField>
        <TextField
          className="col-span-2"
          label={t('common.note')}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
      <p className="mt-4 rounded-lg bg-raised px-4 py-3">
        {after < 0 ? (
          // Paying more than the due leaves an advance.
          <span className="text-warning">
            {t('ledger.willBeAdvance')} <MoneyText paisa={-after} className="font-semibold" />
          </span>
        ) : (
          <>
            <span className="mr-2 text-muted">{t('ledger.dueAfter')}</span>
            <MoneyText paisa={after} className="font-semibold" />
          </>
        )}
      </p>
      <FormActions>
        <Button variant="outline" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" disabled={saving || bad}>
          {t('term.receiveDue')}
        </Button>
      </FormActions>
    </form>
  );
}

function PromiseForm({ customer, onClose }: { customer: CustomerListRow; onClose: () => void }) {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { save, saving } = useSave();
  const today = todayDhaka();
  const [date, setDate] = useState('');
  const [amount, setAmount] = useState('');
  const paisa = amount.trim() ? toPaisa(amount) : 0;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!date || paisa === null) return;
        void save(
          () => setPromise(ctx, { customerId: customer.id, date, amount: paisa || null }),
          'ledger.promiseSaved',
        ).then((ok) => ok && onClose());
      }}
    >
      <div className="grid grid-cols-2 gap-4">
        <DateField
          label={t('term.promiseDate')}
          required
          min={today}
          value={date}
          onChange={setDate}
        />
        <TextField
          label={t('ledger.amount')}
          inputMode="decimal"
          hint={t('ledger.promiseAmountHint')}
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          error={paisa === null ? 'errors.badAmount' : undefined}
        />
      </div>
      <FormActions>
        <Button variant="outline" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" disabled={saving || !date || paisa === null}>
          {t('common.save')}
        </Button>
      </FormActions>
    </form>
  );
}

export function CustomerDetailPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { settings } = useSettings();
  const sale = useSaleSettings();
  const shop = useShop();
  const [dialog, setDialog] = useState<'pay' | 'promise' | 'edit' | null>(null);
  const [deleting, setDeleting] = useState(false);
  const { save: saveDelete } = useSave();
  const navigateAway = useNavigate();

  const { data: customer, isPending } = useQuery({
    queryKey: ['customer', id],
    queryFn: () => getCustomer(ctx.db, id),
  });
  const { data: statement = [] } = useQuery({
    queryKey: ['customer', id, 'statement'],
    queryFn: () => getStatement(ctx.db, id),
  });
  const { data: promises = [] } = useQuery({
    queryKey: ['customer', id, 'promises'],
    queryFn: () => listPromises(ctx.db, id, todayDhaka()),
  });

  if (isPending) return null;
  if (!customer) return <PageHeader title={t('errors.notFound')} backTo="/customers" />;

  const digits = (s: string) => withDigits(s, settings.digits);
  const pending = promises.find((p) => p.status === 'pending');
  const open = (url: string | null) => {
    if (!url) return;
    openUrl(url).catch(() => toast.error(t('ledger.openFailed')));
  };
  const reminder = fillWhatsappTemplate(sale.whatsappTemplate, {
    name: customer.name,
    shop: shop.name,
    balance: formatTaka(Math.max(customer.balance, 0), settings.digits, { symbol: false }),
  });

  return (
    <div className="pb-6">
      <PageHeader
        backTo="/customers"
        title={
          <>
            {customer.name}
            {!!customer.is_vip && (
              <Badge tone="accent" className="ml-3 align-middle">
                <Star className="size-3.5 fill-current" aria-hidden />
                {t('term.vip')}
              </Badge>
            )}
          </>
        }
        subtitle={[
          customer.phone && digits(customer.phone),
          customer.village,
          customer.father_or_ref,
        ]
          .filter(Boolean)
          .join(' · ')}
        actions={
          <>
            {customer.phone && (
              <>
                <PhoneQr
                  phone={customer.phone}
                  name={customer.name}
                  className="size-10 rounded-lg"
                />
                <Button variant="outline" onClick={() => open(telLink(customer.phone as string))}>
                  <Phone className="size-4" aria-hidden />
                  {t('ledger.call')}
                </Button>
                <Button
                  variant="outline"
                  onClick={() => open(whatsappLink(customer.phone as string, reminder))}
                >
                  <MessageCircle className="size-4" aria-hidden />
                  {t('ledger.whatsapp')}
                </Button>
              </>
            )}
            <Button variant="outline" onClick={() => setDialog('edit')}>
              <Pencil className="size-4" aria-hidden />
              {t('common.edit')}
            </Button>
            <Button variant="outline" className="text-danger" onClick={() => setDeleting(true)}>
              <Trash2 className="size-4" aria-hidden />
              {t('common.delete')}
            </Button>
          </>
        }
      />
      <DeleteDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={t('delete.customerTitle')}
        name={customer.name}
        description={t('delete.customerBody')}
        onConfirm={() =>
          void saveDelete(() => deleteCustomer(ctx, customer.id), 'common.deleted').then(
            (ok) => ok && navigateAway('/customers'),
          )
        }
      />

      <section className="flex flex-wrap items-center gap-6 rounded-xl border border-line bg-surface p-6 shadow-card">
        <div className="min-w-52">
          <p className="text-sm text-muted">
            {t(customer.balance < 0 ? 'term.advance' : 'term.due')}
          </p>
          <MoneyText
            paisa={Math.abs(customer.balance)}
            className={cn(
              'text-4xl font-bold',
              customer.balance > 0 ? 'text-danger' : customer.balance < 0 && 'text-success',
            )}
          />
        </div>
        <dl className="flex flex-1 flex-wrap gap-x-10 gap-y-3">
          <div>
            <dt className="text-sm text-muted">{t('term.creditLimit')}</dt>
            <dd>
              {customer.credit_limit != null ? (
                <MoneyText
                  paisa={customer.credit_limit}
                  className={
                    customer.balance > customer.credit_limit ? 'font-medium text-danger' : ''
                  }
                />
              ) : (
                '—'
              )}
            </dd>
          </div>
          <div>
            <dt className="text-sm text-muted">{t('ledger.lastPayment')}</dt>
            <dd>
              {customer.last_payment_at ? (
                <DateText date={dhakaDateOf(customer.last_payment_at)} />
              ) : (
                '—'
              )}
            </dd>
          </div>
          <div>
            <dt className="text-sm text-muted">{t('term.promiseDate')}</dt>
            <dd>
              {pending ? (
                <>
                  <DateText date={pending.promised_date} />
                  {pending.amount != null && (
                    <span className="ml-2 text-muted">
                      (<MoneyText paisa={pending.amount} />)
                    </span>
                  )}
                </>
              ) : (
                '—'
              )}
            </dd>
          </div>
        </dl>
        <div className="flex flex-wrap gap-3">
          <Button variant="outline" onClick={() => setDialog('promise')}>
            <CalendarClock className="size-5" aria-hidden />
            {t('ledger.setPromise')}
          </Button>
          <Button className="h-12 px-6 text-lg" onClick={() => setDialog('pay')}>
            <HandCoins className="size-5" aria-hidden />
            {t('term.receiveDue')}
          </Button>
        </div>
      </section>

      <section className="mt-5 overflow-hidden rounded-xl border border-line bg-surface shadow-card">
        <h2 className="border-b border-line px-6 py-4 text-lg font-semibold">
          {t('term.statement')}
        </h2>
        {statement.length === 0 ? (
          <p className="px-6 py-4 text-muted">{t('ledger.emptyStatement')}</p>
        ) : (
          <table className="w-full">
            <thead>
              <tr className="border-b border-line bg-raised">
                <th className={th}>{t('common.date')}</th>
                <th className={th}>{t('ledger.what')}</th>
                <th className={th}>{t('common.note')}</th>
                <th className={cn(th, 'text-right')}>{t('ledger.dueAdded')}</th>
                <th className={cn(th, 'text-right')}>{t('ledger.paidIn')}</th>
                <th className={cn(th, 'text-right')}>{t('ledger.balance')}</th>
              </tr>
            </thead>
            <tbody>
              {/* Newest first; each row carries the balance after it. */}
              {[...statement].reverse().map((row) => (
                <tr key={row.id} className="border-b border-line last:border-b-0">
                  <td className={td}>
                    <DateText date={dhakaDateOf(row.entry_at)} />
                  </td>
                  <td className={td}>
                    {t(
                      row.ref_type === 'recharge_txn'
                        ? 'ledgerType.recharge'
                        : row.ref_type === 'mfs_txn'
                          ? 'ledgerType.mfs'
                          : `ledgerType.${row.entry_type}`,
                    )}
                    {row.invoice_no && row.ref_id && (
                      <Link
                        to={`/sales/${row.ref_id}`}
                        className="ml-2 text-accent hover:underline"
                      >
                        {digits(row.invoice_no)}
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

      <CustomerMfsSection customerId={customer.id} />
      <CustomerRechargeSection customerId={customer.id} />

      <FormDialog
        open={dialog === 'pay'}
        onOpenChange={(o) => !o && setDialog(null)}
        title={t('term.receiveDue')}
        description={customer.name}
      >
        {dialog === 'pay' && <PaymentForm customer={customer} onClose={() => setDialog(null)} />}
      </FormDialog>
      <FormDialog
        open={dialog === 'promise'}
        onOpenChange={(o) => !o && setDialog(null)}
        title={t('ledger.setPromise')}
        description={customer.name}
      >
        {dialog === 'promise' && (
          <PromiseForm customer={customer} onClose={() => setDialog(null)} />
        )}
      </FormDialog>
      <CustomerFormDialog
        open={dialog === 'edit'}
        onOpenChange={(o) => !o && setDialog(null)}
        customer={customer}
      />
    </div>
  );
}
