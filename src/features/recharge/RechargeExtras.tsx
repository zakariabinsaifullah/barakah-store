import { useQuery } from '@tanstack/react-query';
import { SmartphoneCharging } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useApp } from '@/app/appContext';
import { useSettings } from '@/app/settingsContext';
import { Badge } from '@/components/ui/badge';
import { DateText, MoneyText } from '@/components/values';
import { listRechargeAccounts, listRechargeTxns, rechargeSummary } from '@/db/repos/rechargeRepo';
import { dhakaDateOf, todayDhaka } from '@/domain/dates';
import { withDigits } from '@/domain/digits';
import { cn } from '@/lib/cn';
import { card, OperatorDot } from './shared';

/** Dashboard: today's recharges and each operator's balance. Hidden until an account exists. */
export function RechargeDashboardCard() {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { settings } = useSettings();
  const today = todayDhaka();
  const { data: accounts = [] } = useQuery({
    queryKey: ['recharge', 'accounts'],
    queryFn: () => listRechargeAccounts(ctx.db),
  });
  const { data: sum } = useQuery({
    queryKey: ['recharge', 'summary', today, ''],
    queryFn: () => rechargeSummary(ctx.db, { from: today, to: today }),
    enabled: accounts.length > 0,
  });
  if (accounts.length === 0) return null;
  return (
    <section className={cn(card, 'p-5')}>
      <h2 className="mb-3 flex items-center gap-2 font-semibold">
        <SmartphoneCharging className="size-5 text-muted" aria-hidden />
        <span className="flex-1">{t('nav.recharge')}</span>
        <Link to="/recharge/new" className="text-sm font-medium text-accent">
          {t('nav.rechargeNew')}
        </Link>
      </h2>
      <div className="grid grid-cols-3 gap-3">
        <div>
          <p className="text-sm text-muted">{t('recharge.total')}</p>
          <MoneyText paisa={sum?.recharged ?? 0} className="font-semibold" />
        </div>
        <div>
          <p className="text-sm text-muted">{t('recharge.count')}</p>
          <span className="font-semibold">
            {withDigits(String(sum?.count ?? 0), settings.digits)}
          </span>
        </div>
        <div>
          <p className="text-sm text-muted">{t('mfs.earned')}</p>
          <MoneyText paisa={sum?.commissionEst ?? 0} className="font-semibold text-success" />
        </div>
      </div>
      <ul className="mt-3 border-t border-line pt-2">
        {accounts.map((a) => {
          const low = a.low_alert !== null && a.balance < a.low_alert;
          return (
            <li key={a.id} className="flex items-center gap-2 py-1">
              <OperatorDot operator={a.operator} />
              <span className="min-w-0 flex-1 truncate">
                {t(`recharge.operator.${a.operator}`, { defaultValue: a.operator })}
                {a.label && <span className="text-muted"> · {a.label}</span>}
              </span>
              {low && <Badge tone="danger">{t('mfs.low')}</Badge>}
              <MoneyText paisa={a.balance} className={cn('font-medium', low && 'text-danger')} />
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Customer page: this customer's recharges. Hidden when there are none. */
export function CustomerRechargeSection({ customerId }: { customerId: string }) {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { settings } = useSettings();
  const { data: rows = [] } = useQuery({
    queryKey: ['recharge', 'txns', 'customer', customerId],
    queryFn: () => listRechargeTxns(ctx.db, { customerId, limit: 100 }),
  });
  if (rows.length === 0) return null;
  const td = 'px-6 py-3';
  return (
    <section className="mt-5 overflow-hidden rounded-xl border border-line bg-surface shadow-card">
      <h2 className="border-b border-line px-6 py-4 text-lg font-semibold">
        {t('recharge.customerTitle')}
      </h2>
      <table className="w-full">
        <thead>
          <tr className="border-b border-line bg-raised text-left text-sm text-muted">
            <th className={cn(td, 'font-medium')}>{t('common.date')}</th>
            <th className={cn(td, 'font-medium')}>{t('recharge.operatorLabel')}</th>
            <th className={cn(td, 'font-medium')}>{t('recharge.number')}</th>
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
                  <OperatorDot operator={r.operator} />
                  {t(`recharge.operator.${r.operator}`, { defaultValue: r.operator })}
                  {!!r.voided && <Badge tone="danger">{t('mfs.voided')}</Badge>}
                </span>
              </td>
              <td className={cn(td, 'tabular-nums')}>
                {withDigits(r.customer_phone ?? '—', settings.digits)}
              </td>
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
