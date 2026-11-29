import { useQuery } from '@tanstack/react-query';
import { Save, SmartphoneCharging } from 'lucide-react';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { NavLink } from 'react-router-dom';
import { useApp } from '@/app/appContext';
import { useSettings } from '@/app/settingsContext';
import { useSave } from '@/app/useSave';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { EmptyState } from '@/components/EmptyState';
import { PageHeader } from '@/components/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { TextField } from '@/components/ui/field';
import { DateText, MoneyText } from '@/components/values';
import type { CustomerListRow } from '@/db/repos/customersRepo';
import {
  listRechargeAccounts,
  listRechargeTxns,
  operatorOfNumber,
  rechargeCommission,
  recordRecharge,
} from '@/db/repos/rechargeRepo';
import { dhakaDateOf, todayDhaka } from '@/domain/dates';
import { withDigits } from '@/domain/digits';
import { formatTaka, paisaToInput, toPaisa } from '@/domain/money';
import { normalisePhone } from '@/domain/phone';
import { cn } from '@/lib/cn';
import { CustomerPicker } from '../sales/CustomerPicker';
import { card, OperatorDot, OperatorName } from './shared';
import { toast } from 'sonner';
import { pushDial } from '@/bridge/bridge';
import { useBridgeSettings } from '@/bridge/BridgeParts';
import { buildDialCode, dialQrText } from '@/domain/smsParse';
import { BigNumber, NumberCheckDialog } from '@/components/NumberSafety';

/** Amounts customers ask for most, in taka. */
const QUICK = [20, 50, 100, 200, 500, 1000];

/** "নতুন রিচার্জ": number, amount, Enter. The operator is guessed from the number. */
export function RechargeNewPage() {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { settings } = useSettings();
  const { save, saving } = useSave();
  const today = todayDhaka();
  const phoneRef = useRef<HTMLInputElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const num = (v: number | string) => withDigits(String(v), settings.digits);

  const { data: accounts = [], isFetched } = useQuery({
    queryKey: ['recharge', 'accounts'],
    queryFn: () => listRechargeAccounts(ctx.db),
  });
  const { data: recent = [] } = useQuery({
    queryKey: ['recharge', 'txns', 'recent', today],
    queryFn: () => listRechargeTxns(ctx.db, { from: today, to: today, type: 'recharge', limit: 8 }),
  });

  const [phone, setPhone] = useState('');
  const [amount, setAmount] = useState('');
  const [due, setDue] = useState('');
  const [note, setNote] = useState('');
  const [customer, setCustomer] = useState<CustomerListRow | null>(null);
  // The account the shopkeeper picked by hand; until then it follows the number.
  const [picked, setPicked] = useState('');
  const [confirmLow, setConfirmLow] = useState(false);
  const [checking, setChecking] = useState(false);
  const { data: bridge } = useBridgeSettings();

  const number = normalisePhone(phone);
  const guessed = operatorOfNumber(phone);
  const account =
    accounts.find((a) => a.id === picked) ??
    accounts.find((a) => a.operator === guessed) ??
    accounts[0];
  const { data: history = [] } = useQuery({
    queryKey: ['recharge', 'txns', 'phone', number],
    queryFn: () => listRechargeTxns(ctx.db, { phone: number ?? '', type: 'recharge', limit: 5 }),
    enabled: !!number,
  });

  const a = toPaisa(amount);
  const d = due.trim() ? toPaisa(due) : 0;
  const bad = a === null || a <= 0 || d === null || d < 0 || d > a;
  const dueNoCustomer = !bad && (d as number) > 0 && !customer;
  const low = !!account && !bad && account.balance - (a as number) < 0;
  const canSave = !!account && !!number && !bad && !dueNoCustomer && !saving;

  const submit = (allowLowBalance = false, checked = false) => {
    if (!account || !canSave) return;
    // Always look at the number once more before the load goes out.
    if (!checked) {
      setChecking(true);
      return;
    }
    if (low && !allowLowBalance) {
      setConfirmLow(true);
      return;
    }
    void save(
      () =>
        recordRecharge(ctx, {
          accountId: account.id,
          phone,
          amount: a as number,
          due: d as number,
          customerId: customer?.id ?? null,
          note,
          allowLowBalance,
        }),
      'recharge.saved',
    ).then((ok) => {
      if (!ok) return;
      // Optional: show the recharge code on the paired phone. A person still presses call.
      if (bridge?.enabled && account.dial_template && number) {
        const dial = buildDialCode(account.dial_template, number, a as number);
        void pushDial({
          id: `r-${Date.now()}`,
          title: number,
          sub: `${formatTaka(a as number, settings.digits)} · ${t(`recharge.operator.${account.operator}`)}`,
          dial: dial.code,
        })
          .then(() => toast.info(t(dial.needsPin ? 'bridge.sentNeedsPin' : 'bridge.sentToPhone')))
          .catch(() => toast.error(t('bridge.startFailed')));
      } else if (bridge?.enabled && !account.dial_template) {
        // The phone bridge is on but this account has no code to dial: say so, instead of
        // leaving the shopkeeper waiting for something that will never arrive.
        toast.warning(t('bridge.noDialCode'), { duration: 10000 });
      }
      setPhone('');
      setAmount('');
      setDue('');
      setNote('');
      setCustomer(null);
      setPicked('');
      phoneRef.current?.focus();
    });
  };

  if (isFetched && accounts.length === 0) {
    return (
      <div>
        <PageHeader title={t('nav.rechargeNew')} />
        <EmptyState
          icon={SmartphoneCharging}
          title={t('recharge.noAccounts')}
          help={t('recharge.noAccountsHelp')}
          action={
            <NavLink to="/recharge/balance" className="font-medium text-accent underline">
              {t('nav.rechargeBalance')}
            </NavLink>
          }
        />
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <PageHeader title={t('nav.rechargeNew')} />
      <form
        className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_24rem] gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div className="flex min-h-0 flex-col gap-4">
          <section className={cn(card, 'p-5')}>
            <div className="grid grid-cols-2 gap-4">
              <TextField
                ref={phoneRef}
                autoFocus
                required
                label={t('recharge.number')}
                inputMode="numeric"
                placeholder="01XXXXXXXXX"
                value={phone}
                onChange={(e) => {
                  // A hand-picked account (a number moved to another operator) is kept while
                  // a digit is corrected; it only resets when the operator prefix changes.
                  if (operatorOfNumber(e.target.value) !== operatorOfNumber(phone)) setPicked('');
                  setPhone(e.target.value);
                }}
                onKeyDown={(e) => {
                  // Enter on a complete number moves on to the amount.
                  if (e.key === 'Enter' && number && !amount.trim()) {
                    e.preventDefault();
                    amountRef.current?.focus();
                  }
                }}
                error={phone.trim().length >= 11 && !number ? 'errors.badPhone' : undefined}
                className="[&_input]:text-lg [&_input]:font-semibold [&_input]:tracking-wide"
              />
              <TextField
                ref={amountRef}
                required
                label={t('term.amount')}
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                error={amount.trim() && (a === null || a <= 0) ? 'errors.badAmount' : undefined}
                className="[&_input]:text-lg [&_input]:font-semibold"
              />
            </div>
            <BigNumber
              phone={phone}
              className="mt-3"
              qr={
                number && account
                  ? dialQrText(
                      number,
                      // The recharge code needs the amount; before it is typed the QR holds the
                      // number alone.
                      account.dial_template && a
                        ? buildDialCode(account.dial_template, number, a).code
                        : null,
                      [
                        // Plain letters only: every phone's scanner reads these the same way.
                        a ? `Tk ${paisaToInput(a)}` : null,
                        t('recharge.txn.recharge', { lng: 'en' }),
                        t(`recharge.operator.${account.operator}`, { lng: 'en' }),
                      ]
                        .filter(Boolean)
                        .join(' - '),
                    )
                  : null
              }
            />
            <div
              role="group"
              aria-label={t('recharge.quick')}
              className="mt-3 flex flex-wrap gap-2"
            >
              {QUICK.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => setAmount(String(q))}
                  className={cn(
                    'h-10 min-w-16 rounded-lg border px-3 font-medium transition-colors',
                    a === q * 100
                      ? 'border-accent bg-selected'
                      : 'border-line-strong hover:bg-raised',
                  )}
                >
                  ৳{num(q)}
                </button>
              ))}
            </div>

            <p className="mt-5 mb-2 text-sm font-medium text-muted">{t('recharge.account')}</p>
            <div role="group" className="flex flex-wrap gap-2">
              {accounts.map((acc) => (
                <button
                  key={acc.id}
                  type="button"
                  aria-pressed={acc.id === account?.id}
                  onClick={() => setPicked(acc.id)}
                  className={cn(
                    'rounded-xl border px-4 py-2 text-left transition-colors',
                    acc.id === account?.id
                      ? 'border-accent bg-selected'
                      : 'border-line-strong hover:bg-raised',
                  )}
                >
                  <OperatorName operator={acc.operator} label={acc.label} />
                  <MoneyText paisa={acc.balance} className="block text-sm text-muted" />
                </button>
              ))}
            </div>
            {number && guessed && account && account.operator !== guessed && (
              <p className="mt-2 text-sm text-warning">
                {t('recharge.operatorDiffers', { operator: t(`recharge.operator.${guessed}`) })}
              </p>
            )}
            <TextField
              className="mt-4"
              label={t('common.note')}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </section>

          <section className={cn(card, 'flex min-h-40 flex-1 flex-col overflow-hidden')}>
            <h2 className="flex items-center border-b border-line px-5 py-3 font-semibold">
              <span className="flex-1">{t('recharge.todayRecent')}</span>
              <NavLink to="/recharge/list" className="text-sm font-medium text-accent">
                {t('nav.rechargeList')}
              </NavLink>
            </h2>
            {recent.length === 0 ? (
              <p className="px-5 py-6 text-muted">{t('recharge.noneToday')}</p>
            ) : (
              <ul className="min-h-0 flex-1 overflow-y-auto">
                {recent.map((r) => (
                  <li
                    key={r.id}
                    className={cn(
                      'flex items-center gap-3 border-b border-line px-5 py-2 last:border-b-0',
                      r.voided && 'opacity-50',
                    )}
                  >
                    <span className="w-14 text-sm text-muted tabular-nums">
                      {num(r.txn_at.slice(11, 16))}
                    </span>
                    <OperatorDot operator={r.operator} />
                    <span className="min-w-0 flex-1 truncate tabular-nums">
                      {r.customer_phone ?? ''}
                      {r.customer_name && (
                        <span className="ml-2 text-muted">{r.customer_name}</span>
                      )}
                    </span>
                    {!!r.voided && <Badge tone="danger">{t('mfs.voided')}</Badge>}
                    <MoneyText paisa={r.amount} className="font-medium" />
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <aside className={cn(card, 'flex flex-col p-5')}>
          <p className="mb-1 text-sm font-medium text-muted">{t('term.customer')}</p>
          <CustomerPicker value={customer} onChange={setCustomer} />
          <p className="mt-1 text-sm text-subtle">{t('recharge.customerHint')}</p>
          <TextField
            className="mt-4"
            label={t('mfs.due')}
            inputMode="decimal"
            value={due}
            onChange={(e) => setDue(e.target.value)}
            error={
              d === null || (!bad && false)
                ? 'errors.badAmount'
                : a !== null && d !== null && d > a
                  ? 'errors.badAmount'
                  : dueNoCustomer
                    ? 'errors.mfsDueNeedsCustomer'
                    : undefined
            }
            hint={t('mfs.dueHint')}
          />

          <dl className="mt-5 border-t border-line pt-3">
            {account && (
              <div className="flex items-center justify-between gap-3 py-1.5">
                <dt className="text-muted">{t('recharge.balanceAfter')}</dt>
                <dd>
                  <MoneyText
                    paisa={account.balance - (bad ? 0 : (a as number))}
                    className={cn('font-medium', low && 'text-danger')}
                  />
                </dd>
              </div>
            )}
            <div className="flex items-center justify-between gap-3 py-1.5">
              <dt className="text-muted">{t('recharge.cashNow')}</dt>
              <dd>
                <MoneyText
                  paisa={bad ? 0 : (a as number) - (d as number)}
                  className="font-medium text-success"
                />
              </dd>
            </div>
            {account && !bad && rechargeCommission(account, a as number) > 0 && (
              <div className="flex items-center justify-between gap-3 py-1.5">
                <dt className="text-muted">{t('mfs.commissionEst')}</dt>
                <dd>
                  <MoneyText
                    paisa={rechargeCommission(account, a as number)}
                    className="font-medium text-success"
                  />
                </dd>
              </div>
            )}
          </dl>
          {low && (
            <p className="mt-2 rounded-lg bg-warning/10 px-3 py-2 text-sm text-warning">
              {t('recharge.lowBalance')}
            </p>
          )}

          {history.length > 0 && (
            <div className="mt-4 border-t border-line pt-3">
              <p className="mb-1 text-sm font-medium text-muted">{t('recharge.numberHistory')}</p>
              <ul>
                {history.map((h) => (
                  <li
                    key={h.id}
                    className={cn(
                      'flex items-center justify-between gap-3 py-1 text-sm',
                      h.voided && 'opacity-50',
                    )}
                  >
                    <DateText date={dhakaDateOf(h.txn_at)} className="text-muted" />
                    <button
                      type="button"
                      title={t('recharge.sameAgain')}
                      onClick={() => setAmount(String(h.amount / 100))}
                      className="font-medium hover:underline"
                    >
                      <MoneyText paisa={h.amount} />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <Button type="submit" className="mt-auto h-12 text-lg" disabled={!canSave}>
            <Save className="size-5" aria-hidden />
            {t('common.save')}
          </Button>
        </aside>
      </form>

      <ConfirmDialog
        open={confirmLow}
        onOpenChange={setConfirmLow}
        title={t('recharge.lowBalanceTitle')}
        description={t('recharge.lowBalanceBody')}
        onConfirm={() => submit(true, true)}
      />
      {number && !bad && account && (
        <NumberCheckDialog
          open={checking}
          onOpenChange={setChecking}
          phone={number}
          amount={a as number}
          what={`${t('recharge.txn.recharge')} · ${t(`recharge.operator.${account.operator}`)}`}
          service="recharge"
          onConfirm={() => submit(false, true)}
        />
      )}
    </div>
  );
}
