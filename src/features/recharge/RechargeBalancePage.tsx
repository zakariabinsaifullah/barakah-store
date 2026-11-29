import { useQuery } from '@tanstack/react-query';
import { Ban, Pencil, Plus, Scale, ShoppingBag, SmartphoneCharging, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { NavLink } from 'react-router-dom';
import { useApp } from '@/app/appContext';
import { useSettings } from '@/app/settingsContext';
import { useSave } from '@/app/useSave';
import { DeleteDialog } from '@/components/DeleteDialog';
import { EmptyState } from '@/components/EmptyState';
import { PageHeader } from '@/components/PageHeader';
import { PhoneNumber } from '@/components/PhoneQr';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { FormActions, FormDialog } from '@/components/ui/dialog';
import { CheckField, SelectField, TextField } from '@/components/ui/field';
import { DateText, MoneyText } from '@/components/values';
import { listCompanies, listSrs } from '@/db/repos/companiesRepo';
import { deleteRechargeAccount } from '@/db/repos/deleteRepo';
import {
  buyLoad,
  createRechargeAccount,
  listRechargeAccounts,
  listRechargeTxns,
  loadForCost,
  operatorOfNumber,
  RECHARGE_OPERATORS,
  type RechargeAccountRow,
  type RechargeOperator,
  type RechargeTxnRow,
  setRechargeBalance,
  updateRechargeAccount,
  voidRechargeTxn,
} from '@/db/repos/rechargeRepo';
import { dhakaDateOf } from '@/domain/dates';
import { withDigits } from '@/domain/digits';
import { paisaToInput, toPaisa } from '@/domain/money';
import { cn } from '@/lib/cn';
import { card, OperatorName } from './shared';
import { normalisePhone } from '@/domain/phone';
import { buildDialCode, isValidDialTemplate } from '@/domain/smsParse';

function AccountForm({
  account,
  commonNumber,
  onClose,
}: {
  account: RechargeAccountRow | null;
  commonNumber: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { settings } = useSettings();
  const { save, saving } = useSave();
  const money = (v: number | null | undefined) => (v ? paisaToInput(v, settings.digits) : '');
  const [operator, setOperator] = useState<RechargeOperator>(account?.operator ?? 'gp');
  const [number, setNumber] = useState(account?.number ?? commonNumber);
  const [label, setLabel] = useState(account?.label ?? '');
  const [rate, setRate] = useState(money(account?.rate));
  const [low, setLow] = useState(money(account?.low_alert));
  const [active, setActive] = useState(account ? !!account.is_active : true);
  const parse = (text: string) => (text.trim() ? toPaisa(text) : 0);
  // Empty is fine (add it later); anything typed must be a real mobile number.
  const numberBad = !!number.trim() && !normalisePhone(number);
  const guessed = operatorOfNumber(number);
  const [template, setTemplate] = useState(account?.dial_template ?? '');
  const templateBad = !!template.trim() && !isValidDialTemplate(template);
  const sample =
    template.trim() && !templateBad ? buildDialCode(template, '01711111111', 5000) : null;
  const r = parse(rate);
  const l = parse(low);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (r === null || l === null || numberBad || templateBad) return;
        const input = {
          operator,
          number,
          label,
          rate: r,
          low_alert: l > 0 ? l : null,
          note: account?.note ?? null,
          dial_template: template,
        };
        void save(() =>
          account
            ? updateRechargeAccount(ctx, account.id, { ...input, is_active: active })
            : createRechargeAccount(ctx, input),
        ).then((ok) => ok && onClose());
      }}
    >
      <div className="grid grid-cols-2 gap-4">
        <SelectField
          label={t('recharge.operatorLabel')}
          value={operator}
          onChange={(e) => setOperator(e.target.value as RechargeOperator)}
        >
          {RECHARGE_OPERATORS.map((o) => (
            <option key={o} value={o}>
              {t(`recharge.operator.${o}`)}
            </option>
          ))}
        </SelectField>
        <TextField
          label={t('recharge.retailerNumber')}
          inputMode="numeric"
          value={number}
          onChange={(e) => setNumber(e.target.value)}
          error={numberBad ? 'errors.badPhone' : undefined}
          hint={
            numberBad
              ? undefined
              : !number.trim()
                ? t('account.numberLater')
                : guessed && operator !== 'other' && guessed !== operator
                  ? t('account.numberOtherOperator', {
                      operator: t(`recharge.operator.${guessed}`),
                    })
                  : t('account.numberOk')
          }
        />
        <TextField
          label={t('mfs.label')}
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          hint={t('recharge.labelHint')}
        />
        <TextField
          label={t('recharge.rate')}
          inputMode="decimal"
          value={rate}
          onChange={(e) => setRate(e.target.value)}
          error={r === null ? 'errors.badAmount' : undefined}
          hint={t('recharge.rateHint')}
        />
        <TextField
          className="col-span-2"
          label={t('mfs.lowAlert')}
          inputMode="decimal"
          value={low}
          onChange={(e) => setLow(e.target.value)}
          error={l === null ? 'errors.badAmount' : undefined}
          hint={t('recharge.lowAlertHint')}
        />
        <TextField
          className="col-span-2 [&_input]:font-mono"
          label={t('bridge.dialTemplate')}
          value={template}
          onChange={(e) => setTemplate(e.target.value)}
          placeholder="*123*{number}*{amount}*{pin}#"
          spellCheck={false}
          error={templateBad ? 'errors.badDialTemplate' : undefined}
          hint={
            sample
              ? `${t('bridge.dialSample')} ${sample.code}${sample.needsPin ? ` (${t('bridge.pinByHand')})` : ''}`
              : t('bridge.dialTemplateHint')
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

function BalanceForm({ account, onClose }: { account: RechargeAccountRow; onClose: () => void }) {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { save, saving } = useSave();
  const [amount, setAmount] = useState('');
  const value = amount.trim() ? toPaisa(amount) : null;
  const diff = value !== null ? value - account.balance : null;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (value === null) return;
        void save(
          () => setRechargeBalance(ctx, { accountId: account.id, actual: value }),
          'mfs.balanceSaved',
        ).then((ok) => ok && onClose());
      }}
    >
      <p className="mb-4 text-muted">{t('recharge.balanceHelp')}</p>
      <p className="mb-4 flex items-center justify-between rounded-lg bg-raised px-4 py-3">
        <OperatorName operator={account.operator} label={account.label} />
        <span>
          <span className="mr-2 text-sm text-muted">{t('mfs.appBalance')}</span>
          <MoneyText paisa={account.balance} className="font-semibold" />
        </span>
      </p>
      <TextField
        autoFocus
        required
        label={t('mfs.actualBalance')}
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

/** "লোড কিনুন": what the load costs, what arrives in the account, and how much is paid now. */
function BuyForm({ account, onClose }: { account: RechargeAccountRow; onClose: () => void }) {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { settings } = useSettings();
  const { save, saving } = useSave();
  const { data: companies = [], isFetched } = useQuery({
    queryKey: ['companies', 'recharge'],
    queryFn: () => listCompanies(ctx.db, { group: 'recharge' }),
  });
  const matching = companies.filter((c) => c.recharge_operator === account.operator);
  const [companyId, setCompanyId] = useState('');
  const company = matching.find((c) => c.id === companyId) ?? matching[0];
  const { data: srs = [] } = useQuery({
    queryKey: ['srs', company?.id],
    queryFn: () => listSrs(ctx.db, company?.id ?? ''),
    enabled: !!company,
  });
  const [srId, setSrId] = useState('');
  const [cost, setCost] = useState('');
  const [load, setLoad] = useState<string | null>(null);
  const [paid, setPaid] = useState('');
  const [note, setNote] = useState('');

  const c = toPaisa(cost);
  // Until typed over, the load follows the cost at the account's commission rate.
  const suggested = c !== null && c > 0 ? loadForCost(account, c) : 0;
  const l = load === null ? suggested : toPaisa(load);
  // An empty "paid" box means the whole cost was paid now.
  const p = paid.trim() ? toPaisa(paid) : c;
  const bad = c === null || c <= 0 || l === null || l < c || p === null || p < 0 || p > c;
  const owed = bad ? 0 : (c as number) - (p as number);

  if (isFetched && matching.length === 0) {
    return (
      <div>
        <p className="rounded-lg bg-warning/10 px-4 py-3 text-warning">
          {t('recharge.noCompany', { operator: t(`recharge.operator.${account.operator}`) })}
        </p>
        <FormActions>
          <Button variant="outline" onClick={onClose}>
            {t('common.close')}
          </Button>
          <NavLink
            to="/companies/recharge"
            className="inline-flex h-10 items-center rounded-lg bg-primary px-4 font-medium text-primary-fg"
          >
            {t('mfsAgent.addCompany')}
          </NavLink>
        </FormActions>
      </div>
    );
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (bad || !company) return;
        void save(
          () =>
            buyLoad(ctx, {
              accountId: account.id,
              companyId: company.id,
              srId,
              load: l as number,
              cost: c as number,
              paid: p as number,
              note,
            }),
          'recharge.bought',
        ).then((ok) => ok && onClose());
      }}
    >
      <p className="mb-4 flex items-center justify-between rounded-lg bg-raised px-4 py-3">
        <OperatorName operator={account.operator} label={account.label} />
        <MoneyText paisa={account.balance} className="font-semibold" />
      </p>
      <div className="grid grid-cols-2 gap-4">
        <SelectField
          label={t('mfsAgent.company')}
          value={company?.id ?? ''}
          onChange={(e) => {
            setCompanyId(e.target.value);
            setSrId(''); // an SR belongs to one company
          }}
        >
          {matching.map((co) => (
            <option key={co.id} value={co.id}>
              {co.name}
            </option>
          ))}
        </SelectField>
        <SelectField label={t('term.sr')} value={srId} onChange={(e) => setSrId(e.target.value)}>
          <option value="">—</option>
          {srs
            .filter((s) => s.is_active)
            .map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
        </SelectField>
        <TextField
          autoFocus
          required
          label={t('recharge.costLabel')}
          inputMode="decimal"
          value={cost}
          onChange={(e) => setCost(e.target.value)}
          error={cost.trim() && (c === null || c <= 0) ? 'errors.badAmount' : undefined}
          hint={t('recharge.costHint')}
        />
        <TextField
          required
          label={t('recharge.loadLabel')}
          inputMode="decimal"
          value={load ?? (suggested ? paisaToInput(suggested, settings.digits) : '')}
          onChange={(e) => setLoad(e.target.value)}
          error={l === null || (c !== null && l !== null && l < c) ? 'errors.badAmount' : undefined}
          hint={t('recharge.loadHint')}
        />
        <TextField
          label={t('recharge.paidNow')}
          inputMode="decimal"
          value={paid}
          onChange={(e) => setPaid(e.target.value)}
          error={
            paid.trim() && (p === null || (c !== null && p > c)) ? 'errors.badAmount' : undefined
          }
          hint={t('mfsAgent.cashHint')}
        />
        <TextField
          label={t('common.note')}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
      <dl className="mt-4 space-y-1 rounded-lg bg-raised px-4 py-3">
        <div className="flex justify-between gap-3">
          <dt className="text-muted">{t('recharge.commissionGot')}</dt>
          <dd>
            <MoneyText
              paisa={bad ? 0 : (l as number) - (c as number)}
              className="font-medium text-success"
            />
          </dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-muted">{t('recharge.fromShopCash')}</dt>
          <dd>
            <MoneyText paisa={bad ? 0 : (p as number)} className="font-medium" />
          </dd>
        </div>
        {owed > 0 && (
          <div className="flex justify-between gap-3">
            <dt className="text-muted">{t('mfsAgent.restOwed')}</dt>
            <dd>
              <MoneyText paisa={owed} className="font-medium text-warning" />
            </dd>
          </div>
        )}
      </dl>
      <FormActions>
        <Button variant="outline" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" disabled={saving || bad || !company}>
          {t('common.save')}
        </Button>
      </FormActions>
    </form>
  );
}

type Dialog = { kind: 'new' } | { kind: 'edit' | 'balance' | 'buy'; account: RechargeAccountRow };

/** "ব্যালেন্স ও লোড কেনা": each operator's retailer balance, and buying load for it. */
export function RechargeBalancePage() {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { settings } = useSettings();
  const { save } = useSave();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [deleting, setDeleting] = useState<RechargeAccountRow | null>(null);
  const [voiding, setVoiding] = useState<RechargeTxnRow | null>(null);
  const { data: accounts = [], isFetched } = useQuery({
    queryKey: ['recharge', 'accounts', 'all'],
    queryFn: () => listRechargeAccounts(ctx.db, { includeInactive: true }),
  });
  const { data: buys = [] } = useQuery({
    queryKey: ['recharge', 'txns', 'buys'],
    queryFn: () => listRechargeTxns(ctx.db, { type: 'buy', limit: 30 }),
  });
  const total = accounts.filter((a) => a.is_active).reduce((s, a) => s + a.balance, 0);
  const close = () => setDialog(null);
  const title =
    dialog?.kind === 'balance'
      ? 'mfs.matchBalance'
      : dialog?.kind === 'buy'
        ? 'recharge.buy'
        : dialog?.kind === 'edit'
          ? 'recharge.editAccount'
          : 'recharge.addAccount';

  return (
    <div>
      <PageHeader
        title={t('nav.rechargeBalance')}
        subtitle={
          <>
            {t('recharge.totalBalance')}{' '}
            <MoneyText paisa={total} className="font-semibold text-ink" />
          </>
        }
        actions={
          <Button onClick={() => setDialog({ kind: 'new' })}>
            <Plus className="size-5" aria-hidden />
            {t('recharge.addAccount')}
          </Button>
        }
      />
      {isFetched && accounts.length === 0 ? (
        <div className={card}>
          <EmptyState
            icon={SmartphoneCharging}
            title={t('recharge.noAccounts')}
            help={t('recharge.noAccountsHelp')}
          />
        </div>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(22rem,1fr))] gap-4">
          {accounts.map((a) => {
            const low = a.low_alert !== null && a.balance < a.low_alert;
            const iconButton =
              'flex size-8 items-center justify-center rounded-md text-muted hover:bg-raised';
            return (
              <section
                key={a.id}
                className={cn(card, 'flex flex-col p-5', !a.is_active && 'opacity-60')}
              >
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-lg font-semibold">
                      <OperatorName operator={a.operator} label={a.label} />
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
                    className={cn(iconButton, 'hover:text-ink')}
                  >
                    <Pencil className="size-4" aria-hidden />
                  </button>
                  <button
                    type="button"
                    title={t('common.delete')}
                    aria-label={t('common.delete')}
                    onClick={() => setDeleting(a)}
                    className={cn(iconButton, 'hover:text-danger')}
                  >
                    <Trash2 className="size-4" aria-hidden />
                  </button>
                </div>
                <p className="mt-4 text-sm text-muted">{t('recharge.balance')}</p>
                <MoneyText
                  paisa={a.balance}
                  className={cn('text-3xl font-semibold', (low || a.balance < 0) && 'text-danger')}
                />
                <div className="mt-4 flex gap-2">
                  <Button className="flex-1" onClick={() => setDialog({ kind: 'buy', account: a })}>
                    <ShoppingBag className="size-4.5" aria-hidden />
                    {t('recharge.buy')}
                  </Button>
                  <Button
                    variant="outline"
                    className="flex-1"
                    onClick={() => setDialog({ kind: 'balance', account: a })}
                  >
                    <Scale className="size-4.5" aria-hidden />
                    {t('mfs.matchBalance')}
                  </Button>
                </div>
              </section>
            );
          })}
        </div>
      )}

      {buys.length > 0 && (
        <section className={cn(card, 'mt-4 overflow-hidden')}>
          <h2 className="border-b border-line px-5 py-3 font-semibold">
            {t('recharge.recentBuys')}
          </h2>
          <ul>
            {buys.map((r) => (
              <li
                key={r.id}
                className={cn(
                  'flex items-center gap-3 border-b border-line px-5 py-2.5 last:border-b-0',
                  r.voided && 'opacity-50',
                )}
              >
                <span className="w-40 text-sm text-muted">
                  <DateText date={dhakaDateOf(r.txn_at)} />{' '}
                  {withDigits(r.txn_at.slice(11, 16), settings.digits)}
                </span>
                <span className="min-w-0 flex-1 truncate">
                  <OperatorName operator={r.operator} />
                  <span className="ml-3 text-muted">
                    {[r.company_name, r.sr_name].filter(Boolean).join(' · ')}
                  </span>
                </span>
                <span className="text-sm text-muted">
                  {t('recharge.cost')} <MoneyText paisa={r.cost} />
                  {r.due_amount > 0 && (
                    <span className="ml-3 text-warning">
                      {t('term.due')} <MoneyText paisa={r.due_amount} />
                    </span>
                  )}
                </span>
                <MoneyText paisa={r.amount} className="w-28 text-right font-medium" />
                {r.voided ? (
                  <Badge tone="danger">{t('mfs.voided')}</Badge>
                ) : (
                  <button
                    type="button"
                    title={t('mfs.void')}
                    aria-label={t('mfs.void')}
                    onClick={() => setVoiding(r)}
                    className="inline-flex size-8 items-center justify-center rounded-md text-muted hover:bg-raised hover:text-danger"
                  >
                    <Ban className="size-4.5" aria-hidden />
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <FormDialog
        open={!!dialog}
        onOpenChange={(open) => !open && close()}
        title={t(title)}
        wide={dialog?.kind === 'buy'}
      >
        {dialog?.kind === 'new' && (
          <AccountForm account={null} commonNumber={accounts[0]?.number ?? ''} onClose={close} />
        )}
        {dialog?.kind === 'edit' && (
          <AccountForm account={dialog.account} commonNumber="" onClose={close} />
        )}
        {dialog?.kind === 'balance' && <BalanceForm account={dialog.account} onClose={close} />}
        {dialog?.kind === 'buy' && <BuyForm account={dialog.account} onClose={close} />}
      </FormDialog>
      <DeleteDialog
        open={!!deleting}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={t('recharge.deleteTitle')}
        name={deleting ? t(`recharge.operator.${deleting.operator}`) : ''}
        description={t('recharge.deleteBody')}
        onConfirm={() => {
          if (deleting) void save(() => deleteRechargeAccount(ctx, deleting.id), 'common.deleted');
        }}
      />
      <DeleteDialog
        open={!!voiding}
        onOpenChange={(open) => !open && setVoiding(null)}
        title={t('recharge.voidTitle')}
        description={t('recharge.voidBuyBody')}
        confirmLabel={t('mfs.void')}
        onConfirm={() => {
          if (voiding) void save(() => voidRechargeTxn(ctx, voiding.id), 'mfs.voidDone');
        }}
      />
    </div>
  );
}
