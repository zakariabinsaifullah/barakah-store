import { useQuery } from '@tanstack/react-query';
import { Smartphone } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useApp } from '@/app/appContext';
import { useSettings } from '@/app/settingsContext';
import { useSave } from '@/app/useSave';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { TextField } from '@/components/ui/field';
import { DateText, MoneyText } from '@/components/values';
import {
  getMfsLimits,
  listMfsAccounts,
  listMfsTxns,
  mfsCashBalance,
  mfsSummary,
  setMfsLimits,
} from '@/db/repos/mfsRepo';
import { dhakaDateOf, todayDhaka } from '@/domain/dates';
import { withDigits } from '@/domain/digits';
import { paisaToInput, toPaisa } from '@/domain/money';
import { cn } from '@/lib/cn';
import { card, ProviderDot } from './shared';

/** Dashboard: today's mobile banking and what the wallets hold. Hidden until a wallet exists. */
export function MfsDashboardCard() {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const today = todayDhaka();
  const { data: accounts = [] } = useQuery({
    queryKey: ['mfs', 'accounts'],
    queryFn: () => listMfsAccounts(ctx.db),
  });
  const { data: sum } = useQuery({
    queryKey: ['mfs', 'summary', today, ''],
    queryFn: () => mfsSummary(ctx.db, { from: today, to: today }),
    enabled: accounts.length > 0,
  });
  const { data: drawer = 0 } = useQuery({
    queryKey: ['mfs', 'cash'],
    queryFn: () => mfsCashBalance(ctx.db),
    enabled: accounts.length > 0,
  });
  if (accounts.length === 0) return null;
  const figure = (label: string, value: number, tone = '') => (
    <div>
      <p className="text-sm text-muted">{label}</p>
      <MoneyText paisa={value} className={cn('font-semibold', tone)} />
    </div>
  );
  return (
    <section className={cn(card, 'p-5')}>
      <h2 className="mb-3 flex items-center gap-2 font-semibold">
        <Smartphone className="size-5 text-muted" aria-hidden />
        <span className="flex-1">{t('nav.mfs')}</span>
        <Link to="/mfs/new" className="text-sm font-medium text-accent">
          {t('nav.mfsNew')}
        </Link>
      </h2>
      <div className="grid grid-cols-3 gap-3">
        {figure(t('mfs.txn.cash_in'), sum?.cashIn ?? 0)}
        {figure(t('mfs.txn.cash_out'), sum?.cashOut ?? 0)}
        {figure(t('mfs.earned'), (sum?.commissionEst ?? 0) + (sum?.charges ?? 0), 'text-success')}
      </div>
      <ul className="mt-3 border-t border-line pt-2">
        {accounts.map((a) => {
          const low = a.low_alert !== null && a.balance < a.low_alert;
          return (
            <li key={a.id} className="flex items-center gap-2 py-1">
              <ProviderDot provider={a.provider} />
              <span className="min-w-0 flex-1 truncate">
                {t(`mfs.provider.${a.provider}`)}
                <span className="text-muted">
                  {' '}
                  · {a.label || t(`mfs.accountType.${a.account_type}`)}
                </span>
              </span>
              {low && <Badge tone="danger">{t('mfs.low')}</Badge>}
              <MoneyText paisa={a.balance} className={cn('font-medium', low && 'text-danger')} />
            </li>
          );
        })}
        <li className="flex items-center gap-2 py-1 text-muted">
          <span className="flex-1">{t('mfs.drawer')}</span>
          <MoneyText paisa={drawer} className="font-medium text-ink" />
        </li>
      </ul>
    </section>
  );
}

/** Customer page: this customer's mobile-banking transactions. Hidden when there are none. */
export function CustomerMfsSection({ customerId }: { customerId: string }) {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { settings } = useSettings();
  const { data: rows = [] } = useQuery({
    queryKey: ['mfs', 'txns', 'customer', customerId],
    queryFn: () => listMfsTxns(ctx.db, { customerId, limit: 100 }),
  });
  if (rows.length === 0) return null;
  const td = 'px-6 py-3';
  return (
    <section className="mt-5 overflow-hidden rounded-xl border border-line bg-surface shadow-card">
      <h2 className="border-b border-line px-6 py-4 text-lg font-semibold">
        {t('mfs.customerTitle')}
      </h2>
      <table className="w-full">
        <thead>
          <tr className="border-b border-line bg-raised text-left text-sm text-muted">
            <th className={cn(td, 'font-medium')}>{t('common.date')}</th>
            <th className={cn(td, 'font-medium')}>{t('mfs.type')}</th>
            <th className={cn(td, 'font-medium')}>{t('mfs.trxId')}</th>
            <th className={cn(td, 'text-right font-medium')}>{t('term.amount')}</th>
            <th className={cn(td, 'text-right font-medium')}>{t('term.due')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={r.id}
              className={cn('border-b border-line last:border-b-0', r.voided && 'opacity-50')}
            >
              <td className={td}>
                <DateText date={dhakaDateOf(r.txn_at)} />{' '}
                <span className="text-sm text-muted">
                  {withDigits(r.txn_at.slice(11, 16), settings.digits)}
                </span>
              </td>
              <td className={td}>
                <span className="inline-flex items-center gap-2">
                  {r.provider && <ProviderDot provider={r.provider} />}
                  {t(`mfs.txn.${r.txn_type}`)}
                  {!!r.voided && <Badge tone="danger">{t('mfs.voided')}</Badge>}
                </span>
              </td>
              <td className={cn(td, 'text-muted')}>{r.trx_id ?? '—'}</td>
              <td className={cn(td, 'text-right')}>
                <MoneyText paisa={r.amount} className="font-medium" />
              </td>
              <td className={cn(td, 'text-right')}>
                {r.due_amount > 0 ? (
                  <MoneyText paisa={r.due_amount} className="text-danger" />
                ) : (
                  '—'
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/** Settings: how much one number may cash in or out in a day before the app warns. */
export function MfsSettingsCard() {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { settings } = useSettings();
  const { save, saving } = useSave();
  const { data: limits } = useQuery({
    queryKey: ['mfs', 'limits'],
    queryFn: () => getMfsLimits(ctx.db),
  });
  const [cashIn, setCashIn] = useState<string | null>(null);
  const [cashOut, setCashOut] = useState<string | null>(null);
  const shown = (typed: string | null, saved: number | undefined) =>
    typed ?? (saved ? paisaToInput(saved, settings.digits) : '');
  const parse = (text: string) => (text.trim() ? toPaisa(text) : 0);
  const i = parse(shown(cashIn, limits?.cashIn));
  const o = parse(shown(cashOut, limits?.cashOut));

  return (
    <section className="rounded-xl border border-line bg-surface p-6 shadow-card">
      <h2 className="text-lg font-semibold">{t('nav.mfs')}</h2>
      <p className="mt-1 text-muted">{t('mfs.limitHelp')}</p>
      <div className="mt-4 grid max-w-2xl grid-cols-2 gap-4">
        <TextField
          label={t('mfs.limitIn')}
          inputMode="decimal"
          value={shown(cashIn, limits?.cashIn)}
          onChange={(e) => setCashIn(e.target.value)}
          error={i === null ? 'errors.badAmount' : undefined}
          hint={t('mfs.limitHint')}
        />
        <TextField
          label={t('mfs.limitOut')}
          inputMode="decimal"
          value={shown(cashOut, limits?.cashOut)}
          onChange={(e) => setCashOut(e.target.value)}
          error={o === null ? 'errors.badAmount' : undefined}
          hint={t('mfs.limitHint')}
        />
      </div>
      <div className="mt-4 flex justify-end">
        <Button
          variant="outline"
          disabled={saving || i === null || o === null || (cashIn === null && cashOut === null)}
          onClick={() => {
            if (i === null || o === null) return;
            void save(() => setMfsLimits(ctx.db, { cashIn: i, cashOut: o })).then((ok) => {
              if (ok) {
                setCashIn(null);
                setCashOut(null);
              }
            });
          }}
        >
          {t('common.save')}
        </Button>
      </div>
    </section>
  );
}
