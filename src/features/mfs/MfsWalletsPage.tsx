import { useQuery } from '@tanstack/react-query';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Coins,
  Pencil,
  Plus,
  Scale,
  Smartphone,
  Trash2,
} from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useApp } from '@/app/appContext';
import { useSettings } from '@/app/settingsContext';
import { useSave } from '@/app/useSave';
import { EmptyState } from '@/components/EmptyState';
import { PageHeader } from '@/components/PageHeader';
import { PhoneNumber } from '@/components/PhoneQr';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { FormActions, FormDialog } from '@/components/ui/dialog';
import { CheckField, SelectField, TextField } from '@/components/ui/field';
import { MoneyText } from '@/components/values';
import {
  addMfsCommission,
  createMfsAccount,
  listMfsAccounts,
  MFS_PROVIDERS,
  type MfsAccountRow,
  type MfsAccountType,
  mfsCashBalance,
  mfsWalletFlows,
  type MfsProvider,
  setWalletBalance,
  updateMfsAccount,
} from '@/db/repos/mfsRepo';
import { addDays, todayDhaka } from '@/domain/dates';
import { withDigits } from '@/domain/digits';
import { paisaToInput, toPaisa } from '@/domain/money';
import { buildDialCode, isValidMenuCode, MFS_MENU_CODES } from '@/domain/smsParse';
import { cn } from '@/lib/cn';
import { AccountName, card, chip } from './shared';
import { DeleteDialog } from '@/components/DeleteDialog';
import { deleteMfsAccount } from '@/db/repos/deleteRepo';
import { normalisePhone } from '@/domain/phone';

function AccountForm({
  account,
  commonNumber,
  onClose,
}: {
  account: MfsAccountRow | null;
  commonNumber: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { settings } = useSettings();
  const { save, saving } = useSave();
  const money = (v: number | null | undefined) => (v ? paisaToInput(v, settings.digits) : '');
  const [provider, setProvider] = useState<MfsProvider>(account?.provider ?? 'bkash');
  const [accountType, setAccountType] = useState<MfsAccountType>(account?.account_type ?? 'agent');
  // One number usually serves every account, so a new wallet starts with the last one used.
  const [number, setNumber] = useState(account?.number ?? commonNumber);
  const [label, setLabel] = useState(account?.label ?? '');
  const [rateIn, setRateIn] = useState(money(account?.cash_in_rate));
  const [rateOut, setRateOut] = useState(money(account?.cash_out_rate));
  const [low, setLow] = useState(money(account?.low_alert));
  const [active, setActive] = useState(account ? !!account.is_active : true);
  const [dialCode, setDialCode] = useState(account?.dial_template ?? '');
  const dialBad = !!dialCode.trim() && !isValidMenuCode(dialCode);
  const usualCode = MFS_MENU_CODES[provider];
  // With {number} in the code, the phone's dialler gets the customer's number already typed.
  const dialSample =
    dialCode.includes('{') && !dialBad ? buildDialCode(dialCode, '01711111111', 50000) : null;
  const parse = (text: string) => (text.trim() ? toPaisa(text) : 0);
  // Empty is fine (add it later); anything typed must be a real mobile number.
  const numberBad = !!number.trim() && !normalisePhone(number);
  const i = parse(rateIn);
  const o = parse(rateOut);
  const l = parse(low);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (i === null || o === null || l === null || numberBad || dialBad) return;
        const input = {
          provider,
          account_type: accountType,
          number,
          label,
          cash_in_rate: i,
          cash_out_rate: o,
          low_alert: l > 0 ? l : null,
          note: account?.note ?? null,
          dial_template: dialCode,
        };
        void save(() =>
          account
            ? updateMfsAccount(ctx, account.id, { ...input, is_active: active })
            : createMfsAccount(ctx, input),
        ).then((ok) => ok && onClose());
      }}
    >
      <div className="grid grid-cols-2 gap-4">
        <SelectField
          label={t('mfs.providerLabel')}
          value={provider}
          onChange={(e) => setProvider(e.target.value as MfsProvider)}
        >
          {MFS_PROVIDERS.map((p) => (
            <option key={p} value={p}>
              {t(`mfs.provider.${p}`)}
            </option>
          ))}
        </SelectField>
        <SelectField
          label={t('mfs.accountTypeLabel')}
          value={accountType}
          onChange={(e) => setAccountType(e.target.value as MfsAccountType)}
        >
          <option value="agent">{t('mfs.accountType.agent')}</option>
          <option value="personal">{t('mfs.accountType.personal')}</option>
        </SelectField>
        <TextField
          label={t('mfs.number')}
          inputMode="numeric"
          value={number}
          onChange={(e) => setNumber(e.target.value)}
          error={numberBad ? 'errors.badPhone' : undefined}
          hint={number.trim() && !numberBad ? t('account.numberOk') : t('account.numberLater')}
        />
        <TextField
          label={t('mfs.label')}
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          hint={t('mfs.labelHint')}
        />
        <TextField
          label={t('mfs.rateIn')}
          inputMode="decimal"
          value={rateIn}
          onChange={(e) => setRateIn(e.target.value)}
          error={i === null ? 'errors.badAmount' : undefined}
          hint={t('mfs.rateHint')}
        />
        <TextField
          label={t('mfs.rateOut')}
          inputMode="decimal"
          value={rateOut}
          onChange={(e) => setRateOut(e.target.value)}
          error={o === null ? 'errors.badAmount' : undefined}
          hint={t('mfs.rateHint')}
        />
        <TextField
          className="col-span-2"
          label={t('mfs.lowAlert')}
          inputMode="decimal"
          value={low}
          onChange={(e) => setLow(e.target.value)}
          error={l === null ? 'errors.badAmount' : undefined}
          hint={t('mfs.lowAlertHint')}
        />
        <TextField
          className="col-span-2 [&_input]:font-mono"
          label={t('mfs.dialCode')}
          value={dialCode}
          onChange={(e) => setDialCode(e.target.value)}
          placeholder={usualCode ?? '*247#'}
          spellCheck={false}
          error={dialBad ? 'errors.badMenuCode' : undefined}
          hint={
            dialSample
              ? `${t('bridge.dialSample')} ${dialSample.code}${dialSample.needsPin ? ` (${t('bridge.pinByHand')})` : ''}`
              : usualCode
                ? t('mfs.dialCodeHintUsual', { code: usualCode })
                : t('mfs.dialCodeHint')
          }
        />
        {account && (
          <CheckField
            className="col-span-2"
            label={t('mfs.active')}
            checked={active}
            onChange={(e) => setActive(e.target.checked)}
          />
        )}
      </div>
      <FormActions>
        <Button variant="outline" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" disabled={saving}>
          {t('common.save')}
        </Button>
      </FormActions>
    </form>
  );
}

/** One money box: the counted wallet balance, or a commission the provider credited. */
function AmountForm({
  account,
  mode,
  onClose,
}: {
  account: MfsAccountRow;
  mode: 'balance' | 'commission';
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { save, saving } = useSave();
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const value = amount.trim() ? toPaisa(amount) : null;
  const diff = mode === 'balance' && value !== null ? value - account.balance : null;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (value === null || (mode === 'commission' && value <= 0)) return;
        void save(
          () =>
            mode === 'balance'
              ? setWalletBalance(ctx, { accountId: account.id, actual: value, note })
              : addMfsCommission(ctx, { accountId: account.id, amount: value, note }),
          mode === 'balance' ? 'mfs.balanceSaved' : 'mfs.commissionSaved',
        ).then((ok) => ok && onClose());
      }}
    >
      <p className="mb-4 text-muted">
        {t(mode === 'balance' ? 'mfs.balanceHelp' : 'mfs.commissionHelp')}
      </p>
      <p className="mb-4 flex items-center justify-between rounded-lg bg-raised px-4 py-3">
        <AccountName account={account} />
        <span>
          <span className="mr-2 text-sm text-muted">{t('mfs.appBalance')}</span>
          <MoneyText paisa={account.balance} className="font-semibold" />
        </span>
      </p>
      <TextField
        autoFocus
        required
        label={t(mode === 'balance' ? 'mfs.actualBalance' : 'term.amount')}
        inputMode="decimal"
        value={amount}
        onChange={(e) => setAmount(e.target.value)}
        error={amount.trim() && value === null ? 'errors.badAmount' : undefined}
      />
      {diff !== null && (
        <p
          className={cn(
            'mt-2 font-medium',
            diff === 0 ? 'text-success' : diff > 0 ? 'text-accent' : 'text-danger',
          )}
        >
          {diff === 0 ? t('cash.matches') : t(diff > 0 ? 'mfs.diffMore' : 'mfs.diffLess')}{' '}
          {diff !== 0 && <MoneyText paisa={Math.abs(diff)} />}
        </p>
      )}
      <TextField
        className="mt-4"
        label={t('common.note')}
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
      <FormActions>
        <Button variant="outline" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" disabled={saving || value === null}>
          {t('common.save')}
        </Button>
      </FormActions>
    </form>
  );
}

type Period = 'today' | 'week' | 'month' | 'all';
const PERIODS: [Period, string][] = [
  ['today', 'sales.rangeToday'],
  ['week', 'sales.rangeWeek'],
  ['month', 'reports.thisMonth'],
  ['all', 'sales.rangeAll'],
];

type Dialog = { kind: 'new' } | { kind: 'edit' | 'balance' | 'commission'; account: MfsAccountRow };

/** "ওয়ালেট": each bKash / Nagad / Rocket account with the e-money it holds. */
export function MfsWalletsPage() {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { settings } = useSettings();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [deleting, setDeleting] = useState<MfsAccountRow | null>(null);
  const { save } = useSave();
  const { data: accounts = [], isFetched } = useQuery({
    queryKey: ['mfs', 'accounts', 'all'],
    queryFn: () => listMfsAccounts(ctx.db, { includeInactive: true }),
  });
  const { data: drawer = 0 } = useQuery({
    queryKey: ['mfs', 'cash'],
    queryFn: () => mfsCashBalance(ctx.db),
  });
  const eMoney = accounts.filter((a) => a.is_active).reduce((s, a) => s + a.balance, 0);
  // Cash in and cash out per wallet, for the chosen period.
  const [period, setPeriod] = useState<Period>('today');
  const today = todayDhaka();
  const from =
    period === 'today'
      ? today
      : period === 'week'
        ? addDays(today, -6)
        : period === 'month'
          ? `${today.slice(0, 8)}01`
          : undefined;
  const { data: flows = [] } = useQuery({
    queryKey: ['mfs', 'flows', from],
    queryFn: () => mfsWalletFlows(ctx.db, { from }),
  });
  const flowOf = (id: string) => flows.find((f) => f.account_id === id);
  const totalIn = flows.reduce((s, f) => s + f.cashIn + f.sendMoney, 0);
  const totalOut = flows.reduce((s, f) => s + f.cashOut, 0);
  const num = (n: number) => withDigits(String(n), settings.digits);
  const close = () => setDialog(null);

  return (
    <div>
      <PageHeader
        title={t('nav.mfsWallets')}
        actions={
          <Button onClick={() => setDialog({ kind: 'new' })}>
            <Plus className="size-5" aria-hidden />
            {t('mfs.addAccount')}
          </Button>
        }
      />
      <section className="mb-4 grid grid-cols-3 gap-4">
        {(
          [
            ['mfs.totalEMoney', eMoney],
            ['mfs.drawer', drawer],
            ['mfs.totalValue', eMoney + drawer],
          ] as const
        ).map(([label, value]) => (
          <div key={label} className={cn(card, 'px-5 py-4')}>
            <p className="text-sm text-muted">{t(label)}</p>
            <MoneyText
              paisa={value}
              className={cn('mt-1 block text-2xl font-semibold', value < 0 && 'text-danger')}
            />
          </div>
        ))}
      </section>

      <section className={cn(card, 'mb-4 p-5')}>
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <h2 className="flex-1 text-lg font-semibold">{t('mfs.flowTitle')}</h2>
          <div role="group" className="flex flex-wrap gap-2">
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
        </div>
        <div className="grid grid-cols-2 gap-4">
          <div className="flex items-center gap-4 rounded-xl bg-success/10 px-5 py-4">
            <ArrowDownLeft className="size-8 shrink-0 text-success" aria-hidden />
            <div>
              <p className="text-sm text-muted">{t('mfs.flowIn')}</p>
              <MoneyText paisa={totalIn} className="text-2xl font-semibold" />
            </div>
          </div>
          <div className="flex items-center gap-4 rounded-xl bg-danger/10 px-5 py-4">
            <ArrowUpRight className="size-8 shrink-0 text-danger" aria-hidden />
            <div>
              <p className="text-sm text-muted">{t('mfs.flowOut')}</p>
              <MoneyText paisa={totalOut} className="text-2xl font-semibold" />
            </div>
          </div>
        </div>
      </section>

      {isFetched && accounts.length === 0 ? (
        <div className={card}>
          <EmptyState
            icon={Smartphone}
            title={t('mfs.noAccounts')}
            help={t('mfs.noAccountsHelp')}
          />
        </div>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(22rem,1fr))] gap-4">
          {accounts.map((a) => {
            const low = a.low_alert !== null && a.balance < a.low_alert;
            return (
              <section
                key={a.id}
                className={cn(card, 'flex flex-col p-5', !a.is_active && 'opacity-60')}
              >
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-lg font-semibold">
                      <AccountName account={a} />
                    </p>
                    {a.number ? (
                      <PhoneNumber phone={a.number} className="text-muted" />
                    ) : (
                      <button
                        type="button"
                        onClick={() => setDialog({ kind: 'edit', account: a })}
                        className="text-sm text-warning underline"
                      >
                        {t('account.addNumber')}
                      </button>
                    )}
                  </div>
                  {!a.is_active && <Badge>{t('mfs.inactive')}</Badge>}
                  {low && <Badge tone="danger">{t('mfs.low')}</Badge>}
                  <button
                    type="button"
                    title={t('common.edit')}
                    aria-label={t('common.edit')}
                    onClick={() => setDialog({ kind: 'edit', account: a })}
                    className="flex size-8 items-center justify-center rounded-md text-muted hover:bg-raised hover:text-ink"
                  >
                    <Pencil className="size-4" aria-hidden />
                  </button>
                  <button
                    type="button"
                    title={t('common.delete')}
                    aria-label={t('common.delete')}
                    onClick={() => setDeleting(a)}
                    className="flex size-8 items-center justify-center rounded-md text-muted hover:bg-raised hover:text-danger"
                  >
                    <Trash2 className="size-4" aria-hidden />
                  </button>
                </div>
                <p className="mt-4 text-sm text-muted">{t('mfs.eMoney')}</p>
                <MoneyText
                  paisa={a.balance}
                  className={cn('text-3xl font-semibold', (low || a.balance < 0) && 'text-danger')}
                />
                <dl className="mt-4 grid grid-cols-2 gap-2">
                  {(
                    [
                      [
                        'mfs.txn.cash_in',
                        (flowOf(a.id)?.cashIn ?? 0) + (flowOf(a.id)?.sendMoney ?? 0),
                        (flowOf(a.id)?.cashInCount ?? 0) + (flowOf(a.id)?.sendMoneyCount ?? 0),
                        'text-success',
                      ],
                      [
                        'mfs.txn.cash_out',
                        flowOf(a.id)?.cashOut ?? 0,
                        flowOf(a.id)?.cashOutCount ?? 0,
                        'text-danger',
                      ],
                    ] as const
                  ).map(([label, amount, count, tone]) => (
                    <div key={label} className="rounded-lg bg-raised px-3 py-2">
                      <dt className="text-sm text-muted">{t(label)}</dt>
                      <dd>
                        <MoneyText
                          paisa={amount}
                          className={cn('font-semibold', amount > 0 && tone)}
                        />
                        <span className="ml-2 text-sm text-muted">
                          {t('mfs.flowCount', { count: num(count) })}
                        </span>
                      </dd>
                    </div>
                  ))}
                </dl>
                <div className="mt-4 flex gap-2">
                  <Button
                    variant="outline"
                    className="flex-1"
                    onClick={() => setDialog({ kind: 'balance', account: a })}
                  >
                    <Scale className="size-4.5" aria-hidden />
                    {t('mfs.matchBalance')}
                  </Button>
                  <Button
                    variant="outline"
                    className="flex-1"
                    onClick={() => setDialog({ kind: 'commission', account: a })}
                  >
                    <Coins className="size-4.5" aria-hidden />
                    {t('mfs.addCommission')}
                  </Button>
                </div>
              </section>
            );
          })}
        </div>
      )}

      <DeleteDialog
        open={!!deleting}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={t('delete.walletTitle')}
        name={
          deleting
            ? `${t(`mfs.provider.${deleting.provider}`)} · ${deleting.label || t(`mfs.accountType.${deleting.account_type}`)}`
            : ''
        }
        description={t('delete.walletBody')}
        onConfirm={() => {
          if (deleting) void save(() => deleteMfsAccount(ctx, deleting.id), 'common.deleted');
        }}
      />
      <FormDialog
        open={!!dialog}
        onOpenChange={(open) => !open && close()}
        title={t(
          dialog?.kind === 'balance'
            ? 'mfs.matchBalance'
            : dialog?.kind === 'commission'
              ? 'mfs.addCommission'
              : dialog?.kind === 'edit'
                ? 'mfs.editAccount'
                : 'mfs.addAccount',
        )}
      >
        {dialog?.kind === 'new' && (
          <AccountForm account={null} commonNumber={accounts[0]?.number ?? ''} onClose={close} />
        )}
        {dialog?.kind === 'edit' && (
          <AccountForm account={dialog.account} commonNumber="" onClose={close} />
        )}
        {(dialog?.kind === 'balance' || dialog?.kind === 'commission') && (
          <AmountForm account={dialog.account} mode={dialog.kind} onClose={close} />
        )}
      </FormDialog>
    </div>
  );
}
