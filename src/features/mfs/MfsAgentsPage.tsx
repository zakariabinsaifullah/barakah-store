import { useQuery } from '@tanstack/react-query';
import { Ban, Building2, Save } from 'lucide-react';
import { useState } from 'react';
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
import { SelectField, TextField } from '@/components/ui/field';
import { DateText, MoneyText } from '@/components/values';
import { listCompanies, listSrs } from '@/db/repos/companiesRepo';
import {
  listMfsAccounts,
  listMfsTxns,
  MFS_AGENT_TYPES,
  type MfsAgentType,
  mfsCashBalance,
  type MfsProvider,
  type MfsTxnRow,
  recordAgentFloat,
  settleAgent,
  voidMfsTxn,
} from '@/db/repos/mfsRepo';
import { dhakaDateOf } from '@/domain/dates';
import { withDigits } from '@/domain/digits';
import { toPaisa } from '@/domain/money';
import { cn } from '@/lib/cn';
import { AccountName, card, ProviderDot } from './shared';
import { DeleteDialog } from '@/components/DeleteDialog';

/** "এজেন্ট লেনদেন": e-money taken from or given back to a provider's agent, and its money. */
export function MfsAgentsPage() {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { settings } = useSettings();
  const { save, saving } = useSave();

  const { data: companies = [], isFetched } = useQuery({
    queryKey: ['companies', 'mfs'],
    queryFn: () => listCompanies(ctx.db, { group: 'mfs' }),
  });
  const { data: accounts = [] } = useQuery({
    queryKey: ['mfs', 'accounts'],
    queryFn: () => listMfsAccounts(ctx.db),
  });
  const { data: drawer = 0 } = useQuery({
    queryKey: ['mfs', 'cash'],
    queryFn: () => mfsCashBalance(ctx.db),
  });
  const { data: recent = [] } = useQuery({
    queryKey: ['mfs', 'txns', 'agents'],
    queryFn: () => listMfsTxns(ctx.db, { agentsOnly: true, limit: 50 }),
  });

  const [companyId, setCompanyId] = useState('');
  const [type, setType] = useState<MfsAgentType>('b2b_buy');
  const [accountId, setAccountId] = useState('');
  const [srId, setSrId] = useState('');
  const [amount, setAmount] = useState('');
  const [cash, setCash] = useState('');
  const [trxId, setTrxId] = useState('');
  const [note, setNote] = useState('');
  const [voiding, setVoiding] = useState<MfsTxnRow | null>(null);
  const [confirmLow, setConfirmLow] = useState(false);

  const company = companies.find((c) => c.id === companyId) ?? companies[0];
  const { data: srs = [] } = useQuery({
    queryKey: ['srs', company?.id],
    queryFn: () => listSrs(ctx.db, company?.id ?? ''),
    enabled: !!company,
  });
  // Only this provider's wallets can take its float.
  const wallets = accounts.filter((a) => a.provider === company?.mfs_provider);
  const account = wallets.find((a) => a.id === accountId) ?? wallets[0];
  const float = type === 'b2b_buy' || type === 'b2b_return';

  const a = toPaisa(amount);
  // An empty cash box means "all of it now"; type 0 for everything on credit.
  const c = !float ? 0 : cash.trim() ? toPaisa(cash) : a;
  const bad = a === null || a <= 0 || c === null || c < 0 || c > a;
  const rest = bad ? 0 : (a as number) - (c as number);
  const lowWallet =
    type === 'b2b_return' && !!account && !bad && account.balance - (a as number) < 0;
  const canSave = !!company && !bad && !saving && (!float || !!account);

  const submit = (allowLowWallet = false) => {
    if (!company || !canSave) return;
    if (lowWallet && !allowLowWallet) {
      setConfirmLow(true);
      return;
    }
    void save(
      () =>
        float && account
          ? recordAgentFloat(ctx, {
              accountId: account.id,
              companyId: company.id,
              srId,
              type: type as 'b2b_buy' | 'b2b_return',
              amount: a as number,
              cash: c as number,
              trxId,
              note,
              allowLowWallet,
            })
          : settleAgent(ctx, {
              companyId: company.id,
              srId,
              amount: a as number,
              direction: type === 'agent_payment' ? 'pay' : 'receive',
              note,
            }),
      'mfs.saved',
    ).then((ok) => {
      if (!ok) return;
      setAmount('');
      setCash('');
      setTrxId('');
      setNote('');
    });
  };

  if (isFetched && companies.length === 0) {
    return (
      <div>
        <PageHeader title={t('nav.mfsAgents')} />
        <EmptyState
          icon={Building2}
          title={t('mfsAgent.none')}
          help={t('mfsAgent.noneHelp')}
          action={
            <NavLink to="/companies/mfs" className="font-medium text-accent underline">
              {t('mfsAgent.addCompany')}
            </NavLink>
          }
        />
      </div>
    );
  }

  const balanceText = (balance: number) =>
    balance === 0 ? (
      <span className="text-subtle">{t('mfsAgent.settled')}</span>
    ) : (
      <span className={balance > 0 ? 'text-danger' : 'text-success'}>
        {t(balance > 0 ? 'mfsAgent.weOwe' : 'mfsAgent.theyOwe')}{' '}
        <MoneyText paisa={Math.abs(balance)} className="font-semibold" />
      </span>
    );

  return (
    <div className="flex h-full flex-col">
      <PageHeader title={t('nav.mfsAgents')} />
      <div className="grid min-h-0 flex-1 grid-cols-[26rem_minmax(0,1fr)] gap-4">
        <form
          className={cn(card, 'flex flex-col gap-4 overflow-y-auto p-5')}
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <SelectField
            label={t('mfsAgent.company')}
            value={company?.id ?? ''}
            onChange={(e) => {
              setCompanyId(e.target.value);
              setSrId(''); // an SR belongs to one company
            }}
          >
            {companies.map((co) => (
              <option key={co.id} value={co.id}>
                {co.name}
              </option>
            ))}
          </SelectField>
          {company && (
            <p className="-mt-2 rounded-lg bg-raised px-4 py-2.5">{balanceText(company.balance)}</p>
          )}

          <SelectField
            label={t('mfs.type')}
            value={type}
            onChange={(e) => setType(e.target.value as MfsAgentType)}
          >
            {MFS_AGENT_TYPES.map((v) => (
              <option key={v} value={v}>
                {t(`mfs.txn.${v}`)}
              </option>
            ))}
          </SelectField>
          {float &&
            (wallets.length === 0 ? (
              <p className="rounded-lg bg-warning/10 px-4 py-2.5 text-warning">
                {t('mfsAgent.noWallet')}
              </p>
            ) : (
              <SelectField
                label={t('mfs.wallet')}
                value={account?.id ?? ''}
                onChange={(e) => setAccountId(e.target.value)}
              >
                {wallets.map((w) => (
                  <option key={w.id} value={w.id}>
                    {t(`mfs.provider.${w.provider}`)} ·{' '}
                    {w.label || t(`mfs.accountType.${w.account_type}`)}
                  </option>
                ))}
              </SelectField>
            ))}
          {srs.length > 0 && (
            <SelectField
              label={t('mfsAgent.agent')}
              value={srId}
              onChange={(e) => setSrId(e.target.value)}
            >
              <option value="">—</option>
              {srs
                .filter((s) => s.is_active)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
            </SelectField>
          )}
          <TextField
            label={t(float ? 'mfsAgent.eMoney' : 'term.amount')}
            required
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            error={amount.trim() && (a === null || a <= 0) ? 'errors.badAmount' : undefined}
          />
          {float && (
            <TextField
              label={t(type === 'b2b_buy' ? 'mfsAgent.cashPaid' : 'mfsAgent.cashGot')}
              inputMode="decimal"
              value={cash}
              onChange={(e) => setCash(e.target.value)}
              error={
                cash.trim() && (c === null || (a !== null && c > a))
                  ? 'errors.badAmount'
                  : undefined
              }
              hint={t('mfsAgent.cashHint')}
            />
          )}
          {float && rest > 0 && (
            <p className="-mt-2 font-medium text-warning">
              {t(type === 'b2b_buy' ? 'mfsAgent.restOwed' : 'mfsAgent.restCredit')}{' '}
              <MoneyText paisa={rest} />
            </p>
          )}
          {float && (
            <TextField
              label={t('mfs.trxId')}
              value={trxId}
              onChange={(e) => setTrxId(e.target.value)}
            />
          )}
          <TextField
            label={t('common.note')}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <p className="text-sm text-muted">
            {t('mfs.drawer')}: <MoneyText paisa={drawer} className="font-medium text-ink" />
            {account && float && (
              <>
                {' · '}
                <AccountName account={account} />{' '}
                <MoneyText paisa={account.balance} className="font-medium text-ink" />
              </>
            )}
          </p>
          <Button type="submit" className="mt-auto h-12 text-lg" disabled={!canSave}>
            <Save className="size-5" aria-hidden />
            {t('common.save')}
          </Button>
        </form>

        <div className="flex min-h-0 flex-col gap-4">
          <section className={card}>
            <h2 className="flex items-center border-b border-line px-5 py-3 font-semibold">
              <span className="flex-1">{t('mfsAgent.accounts')}</span>
              <NavLink to="/companies/mfs" className="text-sm font-medium text-accent">
                {t('mfsAgent.manage')}
              </NavLink>
            </h2>
            <ul>
              {companies.map((co) => (
                <li
                  key={co.id}
                  className="flex items-center gap-3 border-b border-line px-5 py-2.5 last:border-b-0"
                >
                  {co.mfs_provider && <ProviderDot provider={co.mfs_provider as MfsProvider} />}
                  <NavLink
                    to={`/companies/${co.id}`}
                    className="min-w-0 flex-1 truncate font-medium hover:underline"
                  >
                    {co.name}
                    {co.sr_names && (
                      <span className="ml-2 font-normal text-muted">
                        {co.sr_names.split('\n').join(', ')}
                      </span>
                    )}
                  </NavLink>
                  {balanceText(co.balance)}
                </li>
              ))}
            </ul>
          </section>

          <section className={cn(card, 'flex min-h-40 flex-1 flex-col overflow-hidden')}>
            <h2 className="border-b border-line px-5 py-3 font-semibold">{t('mfsAgent.recent')}</h2>
            {recent.length === 0 ? (
              <p className="px-5 py-6 text-muted">{t('mfsAgent.noRecent')}</p>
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
                    <span className="w-36 text-sm text-muted">
                      <DateText date={dhakaDateOf(r.txn_at)} />{' '}
                      {withDigits(r.txn_at.slice(11, 16), settings.digits)}
                    </span>
                    <span className="min-w-0 flex-1 truncate">
                      <span className="font-medium">{t(`mfs.txn.${r.txn_type}`)}</span>
                      <span className="ml-2 text-muted">
                        {[r.company_name, r.sr_name].filter(Boolean).join(' · ')}
                      </span>
                    </span>
                    {r.due_amount !== 0 && (
                      <span className="text-sm text-muted">
                        {t(r.due_amount > 0 ? 'mfsAgent.owedMore' : 'mfsAgent.owedLess')}{' '}
                        <MoneyText paisa={Math.abs(r.due_amount)} />
                      </span>
                    )}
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
            )}
          </section>
        </div>
      </div>

      <DeleteDialog
        open={!!voiding}
        onOpenChange={(open) => !open && setVoiding(null)}
        title={t('mfs.voidTitle')}
        description={t('mfsAgent.voidBody')}
        confirmLabel={t('mfs.void')}
        onConfirm={() => {
          if (voiding) void save(() => voidMfsTxn(ctx, voiding.id), 'mfs.voidDone');
          setVoiding(null);
        }}
      />
      <ConfirmDialog
        open={confirmLow}
        onOpenChange={setConfirmLow}
        title={t('mfs.lowWalletTitle')}
        description={t('mfs.lowWalletBody')}
        onConfirm={() => submit(true)}
      />
    </div>
  );
}
