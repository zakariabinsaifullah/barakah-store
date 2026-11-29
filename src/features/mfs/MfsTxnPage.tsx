import { useQuery } from '@tanstack/react-query';
import { ArrowDownLeft, ArrowUpRight, Save, Send, Smartphone } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useApp } from '@/app/appContext';
import { useSettings } from '@/app/settingsContext';
import { useSave } from '@/app/useSave';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { EmptyState } from '@/components/EmptyState';
import { PageHeader } from '@/components/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { TextField } from '@/components/ui/field';
import { MoneyText } from '@/components/values';
import type { CustomerListRow } from '@/db/repos/customersRepo';
import {
  getMfsLimits,
  listMfsAccounts,
  listMfsTxns,
  mfsCashBalance,
  mfsCommission,
  mfsDayTotalForPhone,
  type MfsCustomerType,
  mfsEffect,
  recordMfsTxn,
} from '@/db/repos/mfsRepo';
import { todayDhaka } from '@/domain/dates';
import { withDigits } from '@/domain/digits';
import { formatTaka, paisaToInput, toPaisa } from '@/domain/money';
import { normalisePhone } from '@/domain/phone';
import { cn } from '@/lib/cn';
import { CustomerPicker } from '../sales/CustomerPicker';
import { AccountName, card, ProviderDot } from './shared';
import type { MfsPrefill } from '@/bridge/InboxPage';
import { toast } from 'sonner';
import { pushDial } from '@/bridge/bridge';
import { useBridgeSettings } from '@/bridge/BridgeParts';
import { setInboxStatus } from '@/db/repos/bridgeRepo';
import { buildDialCode, dialQrText, mfsDialTemplate } from '@/domain/smsParse';
import { BigNumber, NumberCheckDialog } from '@/components/NumberSafety';

const TYPE_LOOK: Record<MfsCustomerType, [typeof Send, string]> = {
  cash_in: [ArrowDownLeft, 'text-success'],
  cash_out: [ArrowUpRight, 'text-danger'],
  send_money: [Send, 'text-accent'],
};

/** "নতুন লেনদেন": cash in, cash out or send money for a customer, built for the keyboard. */
/** Paisa. An amount this large is asked about once more before it is saved (৳50,000). */
const MFS_BIG_AMOUNT = 5_000_000;

export function MfsTxnPage() {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { settings } = useSettings();
  const { save, saving } = useSave();
  const today = todayDhaka();
  const phoneRef = useRef<HTMLInputElement>(null);

  const { data: accounts = [], isFetched } = useQuery({
    queryKey: ['mfs', 'accounts'],
    queryFn: () => listMfsAccounts(ctx.db),
  });
  const { data: drawer = 0 } = useQuery({
    queryKey: ['mfs', 'cash'],
    queryFn: () => mfsCashBalance(ctx.db),
  });
  const { data: recent = [] } = useQuery({
    queryKey: ['mfs', 'txns', 'recent', today],
    queryFn: () => listMfsTxns(ctx.db, { from: today, to: today, limit: 8 }),
  });

  // Opened from the SMS inbox: the boxes start with what the message seems to say.
  const location = useLocation();
  const navigate = useNavigate();
  const prefill = (location.state as { prefill?: MfsPrefill } | null)?.prefill;
  const [accountId, setAccountId] = useState('');
  const [type, setType] = useState<MfsCustomerType>(prefill?.type ?? 'cash_in');
  const [customer, setCustomer] = useState<CustomerListRow | null>(null);
  const [phone, setPhone] = useState(prefill?.phone ?? '');
  const [amount, setAmount] = useState(prefill?.amount ? paisaToInput(prefill.amount) : '');
  const [charge, setCharge] = useState('');
  const [fee, setFee] = useState(prefill?.fee ? paisaToInput(prefill.fee) : '');
  const [due, setDue] = useState('');
  const [trxId, setTrxId] = useState(prefill?.trxId ?? '');
  const [note, setNote] = useState('');
  const { data: bridge } = useBridgeSettings();
  const [confirmLow, setConfirmLow] = useState(false);
  const [confirmSure, setConfirmSure] = useState(false);
  const [checking, setChecking] = useState(false);
  const amountRef = useRef<HTMLInputElement>(null);
  const number = normalisePhone(phone);
  const { data: limits } = useQuery({
    queryKey: ['mfs', 'limits'],
    queryFn: () => getMfsLimits(ctx.db),
  });
  const { data: doneToday } = useQuery({
    queryKey: ['mfs', 'txns', 'phone', number, today],
    queryFn: () => mfsDayTotalForPhone(ctx.db, number ?? '', today),
    enabled: !!number,
  });

  const account =
    accounts.find((a) => a.id === accountId) ??
    accounts.find((a) => a.provider === prefill?.provider) ??
    accounts[0];
  // Money going out first (cash in, send money), then money coming in (cash out).
  const types: MfsCustomerType[] = ['cash_in', 'send_money', 'cash_out'];
  const kind = types.includes(type) ? type : 'cash_in';
  // Picking a customer fills the number only when none was typed: the money may be going to
  // someone else's number (a relative's), and that must never be silently replaced.
  useEffect(() => {
    if (customer?.phone) setPhone((typed) => (typed.trim() ? typed : (customer.phone ?? typed)));
  }, [customer]);

  const money = (text: string) => (text.trim() ? toPaisa(text) : 0);
  const a = toPaisa(amount);
  const c = money(charge);
  const f = kind === 'send_money' ? money(fee) : 0;
  const d = kind === 'cash_out' ? 0 : money(due);
  const bad = a === null || a <= 0 || c === null || f === null || d === null;
  const dueTooMuch = !bad && (d as number) > (a as number) + (c as number);
  const dueNoCustomer = !bad && (d as number) > 0 && !customer;
  const effect = bad
    ? null
    : mfsEffect(kind, a as number, { charge: c as number, fee: f as number, due: d as number });
  const lowWallet = !!account && !!effect && account.balance + effect.wallet < 0;
  // Cash in and send money go to the customer's number; a cash out comes from it.
  const sendsMoney = kind !== 'cash_out' && !!number;
  const canSave =
    !!account &&
    !bad &&
    !dueTooMuch &&
    !dueNoCustomer &&
    !saving &&
    (kind === 'cash_out' || !!number);
  // A warning only: the provider's own limit is what really applies.
  const limit = kind === 'cash_out' ? (limits?.cashOut ?? 0) : (limits?.cashIn ?? 0);
  const already =
    number && doneToday ? (kind === 'cash_out' ? doneToday.cashOut : doneToday.cashIn) : 0;
  const overLimit = limit > 0 && !bad && already + (a as number) > limit;

  // Two things worth one more look: a very large amount (a phone number typed into the amount
  // box looks like this), and cash going out that the drawer does not have.
  const bigAmount = !bad && (a as number) >= MFS_BIG_AMOUNT;
  const drawerShort = !!effect && effect.cash < 0 && drawer + effect.cash < 0;

  const submit = (allowLowWallet = false, checked = false, sure = false) => {
    if (!account || !canSave) return;
    // E-money is about to leave the wallet: look at the number once more first.
    if (sendsMoney && !checked) {
      setChecking(true);
      return;
    }
    if ((bigAmount || drawerShort) && !sure) {
      setConfirmSure(true);
      return;
    }
    if (lowWallet && !allowLowWallet) {
      setConfirmLow(true);
      return;
    }
    void save(
      () =>
        recordMfsTxn(ctx, {
          accountId: account.id,
          type: kind,
          amount: a as number,
          charge: c as number,
          fee: f as number,
          due: d as number,
          customerId: customer?.id ?? null,
          customerPhone: phone,
          trxId,
          note,
          allowLowWallet,
        }),
      'mfs.saved',
    ).then((ok) => {
      if (!ok) return;
      // Optional: put the customer's number in front of the shopkeeper on the paired phone
      // and open the provider's menu there. A person still does every step and presses call.
      if (bridge?.enabled && sendsMoney && number) {
        const template = mfsDialTemplate(account.provider, account.dial_template);
        if (template) {
          const dial = buildDialCode(template, number, a as number);
          void pushDial({
            id: `m-${Date.now()}`,
            title: number,
            sub: `${formatTaka(a as number, settings.digits)} · ${t(`mfs.txn.${kind}`)} · ${t(`mfs.provider.${account.provider}`)}`,
            dial: dial.code,
          })
            .then(() => toast.info(t('mfs.sentToPhone')))
            .catch(() => toast.error(t('bridge.startFailed')));
        } else {
          toast.warning(t('mfs.noDialCode'), { duration: 10000 });
        }
      }
      if (prefill) {
        // The message has been dealt with; go back for the next one.
        void setInboxStatus(ctx.db, prefill.inboxId, 'done').then(() => navigate('/inbox'));
        return;
      }
      // Ready for the next customer: keep the wallet and the type, clear the rest.
      setCustomer(null);
      setPhone('');
      setAmount('');
      setCharge('');
      setFee('');
      setDue('');
      setTrxId('');
      setNote('');
      phoneRef.current?.focus();
    });
  };

  if (isFetched && accounts.length === 0) {
    return (
      <div>
        <PageHeader title={t('nav.mfsNew')} />
        <EmptyState
          icon={Smartphone}
          title={t('mfs.noAccounts')}
          help={t('mfs.noAccountsHelp')}
          action={
            <NavLink to="/mfs/wallets" className="font-medium text-accent underline">
              {t('nav.mfsWallets')}
            </NavLink>
          }
        />
      </div>
    );
  }

  const line = (label: string, value: number, tone = '') => (
    <div className="flex items-center justify-between gap-3 py-1.5">
      <dt className="text-muted">{label}</dt>
      <dd>
        <MoneyText paisa={value} className={cn('font-medium tabular-nums', tone)} />
      </dd>
    </div>
  );
  const signed = (v: number) => (v > 0 ? 'text-success' : v < 0 ? 'text-danger' : '');

  return (
    <div className="flex h-full flex-col">
      <PageHeader title={t('nav.mfsNew')} />
      {prefill && (
        <p className="mb-3 rounded-lg border border-accent/40 bg-accent/10 px-4 py-2.5 text-accent">
          {t('bridge.fromSms')}
        </p>
      )}
      <form
        className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_24rem] gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div className="flex min-h-0 flex-col gap-4">
          <section className={cn(card, 'p-5')}>
            <p className="mb-2 text-sm font-medium text-muted">{t('mfs.wallet')}</p>
            <div role="group" className="flex flex-wrap gap-2">
              {accounts.map((acc) => (
                <button
                  key={acc.id}
                  type="button"
                  aria-pressed={acc.id === account?.id}
                  onClick={() => setAccountId(acc.id)}
                  className={cn(
                    'rounded-xl border px-4 py-2 text-left transition-colors',
                    acc.id === account?.id
                      ? 'border-accent bg-selected'
                      : 'border-line-strong hover:bg-raised',
                  )}
                >
                  <AccountName account={acc} />
                  <MoneyText paisa={acc.balance} className="block text-sm text-muted" />
                </button>
              ))}
            </div>

            <p className="mt-5 mb-2 text-sm font-medium text-muted">{t('mfs.type')}</p>
            <div role="group" className="flex rounded-xl border border-line bg-raised p-1">
              {types.map((value) => {
                const [Icon, tone] = TYPE_LOOK[value];
                return (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={kind === value}
                    onClick={() => setType(value)}
                    className={cn(
                      'flex min-h-11 flex-1 items-center justify-center gap-2 rounded-lg font-medium transition-colors',
                      kind === value ? 'bg-surface shadow-card' : 'text-muted hover:text-ink',
                    )}
                  >
                    <Icon className={cn('size-5', kind === value && tone)} aria-hidden />
                    {t(`mfs.txn.${value}`)}
                  </button>
                );
              })}
            </div>
            {kind === 'send_money' && (
              <p className="mt-2 text-sm text-muted">{t('mfs.sendHint')}</p>
            )}

            <div className="mt-5 grid grid-cols-2 gap-4">
              <TextField
                ref={phoneRef}
                autoFocus
                // Money going out goes to whatever number the customer names: their own, or
                // someone else's they are sending to. A cash out comes from the customer's own.
                label={t(kind === 'cash_out' ? 'mfs.customerNumber' : 'mfs.toNumber')}
                hint={kind === 'cash_out' ? undefined : t('mfs.toNumberHint')}
                inputMode="numeric"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                onKeyDown={(e) => {
                  // Enter on a complete number moves on to the amount.
                  if (e.key === 'Enter' && number && !amount.trim()) {
                    e.preventDefault();
                    amountRef.current?.focus();
                  }
                }}
                required={kind !== 'cash_out'}
                error={phone.trim().length >= 11 && !number ? 'errors.badPhone' : undefined}
                placeholder="01XXXXXXXXX"
                className="[&_input]:text-lg [&_input]:font-semibold [&_input]:tracking-wide"
              />
              <TextField
                ref={amountRef}
                label={t('term.amount')}
                required
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                error={amount.trim() && (a === null || a <= 0) ? 'errors.badAmount' : undefined}
                className="[&_input]:text-lg [&_input]:font-semibold"
              />
              {kind !== 'cash_out' && (
                <BigNumber
                  phone={phone}
                  className="col-span-2"
                  qr={
                    number && account
                      ? dialQrText(
                          number,
                          (() => {
                            const template = mfsDialTemplate(
                              account.provider,
                              account.dial_template,
                            );
                            return template ? buildDialCode(template, number, a ?? 0).code : null;
                          })(),
                          [
                            // Plain letters only: every phone's scanner reads these the same way.
                            a ? `Tk ${paisaToInput(a)}` : null,
                            t(`mfs.txn.${kind}`, { lng: 'en' }),
                            t(`mfs.provider.${account.provider}`, { lng: 'en' }),
                          ]
                            .filter(Boolean)
                            .join(' - '),
                        )
                      : null
                  }
                />
              )}
              <TextField
                label={t('mfs.trxId')}
                value={trxId}
                onChange={(e) => setTrxId(e.target.value)}
                hint={t('mfs.trxIdHint')}
              />
              <TextField
                label={t('mfs.charge')}
                inputMode="decimal"
                value={charge}
                onChange={(e) => setCharge(e.target.value)}
                error={c === null ? 'errors.badAmount' : undefined}
                hint={t('mfs.chargeHint')}
              />
              {kind === 'send_money' && (
                <TextField
                  label={t('mfs.fee')}
                  inputMode="decimal"
                  value={fee}
                  onChange={(e) => setFee(e.target.value)}
                  error={f === null ? 'errors.badAmount' : undefined}
                  hint={t('mfs.feeHint')}
                />
              )}
              <TextField
                className={kind === 'send_money' ? '' : 'col-span-2'}
                label={t('common.note')}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </div>
          </section>

          <section className={cn(card, 'flex min-h-40 flex-1 flex-col overflow-hidden')}>
            <h2 className="flex items-center border-b border-line px-5 py-3 font-semibold">
              <span className="flex-1">{t('mfs.todayRecent')}</span>
              <NavLink to="/mfs/list" className="text-sm font-medium text-accent">
                {t('nav.mfsList')}
              </NavLink>
            </h2>
            {recent.length === 0 ? (
              <p className="px-5 py-6 text-muted">{t('mfs.noneToday')}</p>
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
                      {withDigits(r.txn_at.slice(11, 16), settings.digits)}
                    </span>
                    {r.provider && <ProviderDot provider={r.provider} />}
                    <span className="min-w-0 flex-1 truncate">
                      {t(`mfs.txn.${r.txn_type}`)}
                      {(r.customer_name || r.customer_phone) && (
                        <span className="ml-2 text-muted">
                          {r.customer_name ?? (r.customer_phone as string)}
                        </span>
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
          <p className="mt-1 text-sm text-subtle">{t('mfs.customerHint')}</p>

          {kind !== 'cash_out' && (
            <TextField
              className="mt-4"
              label={t('mfs.due')}
              inputMode="decimal"
              value={due}
              onChange={(e) => setDue(e.target.value)}
              error={
                d === null
                  ? 'errors.badAmount'
                  : dueTooMuch
                    ? 'errors.badAmount'
                    : dueNoCustomer
                      ? 'errors.mfsDueNeedsCustomer'
                      : undefined
              }
              hint={t('mfs.dueHint')}
            />
          )}

          <dl className="mt-5 border-t border-line pt-3">
            {line(t('mfs.walletChange'), effect?.wallet ?? 0, signed(effect?.wallet ?? 0))}
            {line(t('mfs.cashChange'), effect?.cash ?? 0, signed(effect?.cash ?? 0))}
            {account &&
              effect &&
              line(
                t('mfs.walletAfter'),
                account.balance + effect.wallet,
                lowWallet ? 'text-danger' : '',
              )}
            {effect &&
              line(
                t('mfs.cashAfter'),
                drawer + effect.cash,
                drawer + effect.cash < 0 ? 'text-danger' : '',
              )}
            {account &&
              !bad &&
              mfsCommission(account, kind, a as number) > 0 &&
              line(
                t('mfs.commissionEst'),
                mfsCommission(account, kind, a as number),
                'text-success',
              )}
          </dl>
          {lowWallet && (
            <p className="mt-2 rounded-lg bg-warning/10 px-3 py-2 text-sm text-warning">
              {t('mfs.lowWallet')}
            </p>
          )}
          {already > 0 && (
            <p className="mt-2 text-sm text-muted">
              {t('mfs.alreadyToday')} <MoneyText paisa={already} className="font-medium text-ink" />
            </p>
          )}
          {overLimit && (
            <p className="mt-2 rounded-lg bg-warning/10 px-3 py-2 text-sm text-warning">
              {t('mfs.overLimit')} <MoneyText paisa={limit} />
            </p>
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
        title={t('mfs.lowWalletTitle')}
        description={t('mfs.lowWalletBody')}
        onConfirm={() => submit(true, true, true)}
      />
      <ConfirmDialog
        open={confirmSure}
        onOpenChange={setConfirmSure}
        title={t('mfs.sureTitle')}
        description={
          <>
            {bigAmount && (
              <span className="block">
                {t('mfs.bigAmount', { amount: formatTaka(a ?? 0, settings.digits) })}
              </span>
            )}
            {drawerShort && <span className="block">{t('mfs.drawerShort')}</span>}
          </>
        }
        confirmLabel={t('mfs.sureYes')}
        cancelLabel={t('purchases.goBack')}
        onConfirm={() => submit(false, true, true)}
      />
      {number && !bad && account && (
        <NumberCheckDialog
          open={checking}
          onOpenChange={setChecking}
          phone={number}
          amount={a as number}
          what={`${t(`mfs.txn.${kind}`)} · ${t(`mfs.provider.${account.provider}`)}`}
          service="mfs"
          onConfirm={() => submit(false, true)}
        />
      )}
    </div>
  );
}
