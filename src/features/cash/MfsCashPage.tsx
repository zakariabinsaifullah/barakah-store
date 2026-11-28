import { useQuery } from '@tanstack/react-query';
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, Banknote, Scale, Wallet } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useApp } from '@/app/appContext';
import { useSave } from '@/app/useSave';
import { PageHeader } from '@/components/PageHeader';
import { Button } from '@/components/ui/button';
import { DatePicker } from '@/components/ui/date-picker';
import { FormActions, FormDialog } from '@/components/ui/dialog';
import { TextField } from '@/components/ui/field';
import { MoneyText } from '@/components/values';
import { getDayCash } from '@/db/repos/cashRepo';
import { getMfsDayCash, mfsCashBalance, setMfsCash, transferMfsCash } from '@/db/repos/mfsRepo';
import { todayDhaka } from '@/domain/dates';
import { toPaisa } from '@/domain/money';
import { cn } from '@/lib/cn';

const card = 'rounded-xl border border-line bg-surface shadow-card';
type Mode = 'toMfs' | 'toShop' | 'count';

function MoneyForm({
  mode,
  balance,
  onClose,
}: {
  mode: Mode;
  balance: number;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { save, saving } = useSave();
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const value = amount.trim() ? toPaisa(amount) : null;
  const diff = mode === 'count' && value !== null ? value - balance : null;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (value === null || (mode !== 'count' && value <= 0)) return;
        void save(
          () =>
            mode === 'count'
              ? setMfsCash(ctx, { actual: value, note })
              : transferMfsCash(ctx, { amount: value, direction: mode, note }),
          mode === 'count' ? 'mfsCash.countSaved' : 'mfsCash.transferSaved',
        ).then((ok) => ok && onClose());
      }}
    >
      <p className="mb-4 text-muted">{t(`mfsCash.help.${mode}`)}</p>
      <TextField
        autoFocus
        required
        label={t(mode === 'count' ? 'cash.counted' : 'term.amount')}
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
          {diff === 0 ? t('cash.matches') : t(diff > 0 ? 'cash.over' : 'cash.short')}{' '}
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

/** "মোবাইল ব্যাংকিং ক্যাশ": the notes kept for cash in and cash out, apart from the shop drawer. */
export function MfsCashPage() {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const today = todayDhaka();
  const [day, setDay] = useState(today);
  const [mode, setMode] = useState<Mode | null>(null);
  const { data: cash } = useQuery({
    queryKey: ['mfs', 'cash', 'day', day],
    queryFn: () => getMfsDayCash(ctx.db, day),
  });
  const { data: balance = 0 } = useQuery({
    queryKey: ['mfs', 'cash'],
    queryFn: () => mfsCashBalance(ctx.db),
  });

  const rows: [string, number, 'in' | 'out' | 'adjust'][] = cash
    ? [
        ['mfsCash.fromCustomers', cash.fromCustomers, 'in'],
        ['mfsCash.fromShop', cash.fromShop, 'in'],
        ['mfsCash.toCustomers', cash.toCustomers, 'out'],
        ['mfsCash.toShop', cash.toShop, 'out'],
        ['mfsCash.agents', cash.agents, 'out'],
        ['mfsCash.adjusted', cash.adjusted, 'adjust'],
      ]
    : [];
  const stat = (
    Icon: typeof Wallet,
    tone: string,
    label: string,
    amount: number,
    valueClass = '',
  ) => (
    <div className={cn(card, 'flex items-center gap-4 p-4')}>
      <span className={cn('flex size-12 shrink-0 items-center justify-center rounded-xl', tone)}>
        <Icon className="size-6" strokeWidth={1.75} aria-hidden />
      </span>
      <div className="min-w-0">
        <p className="text-sm text-muted">{label}</p>
        <MoneyText
          paisa={amount}
          className={cn('text-2xl leading-tight font-semibold', valueClass)}
        />
      </div>
    </div>
  );
  const totalIn = cash
    ? cash.fromCustomers + cash.fromShop + Math.max(cash.adjusted, 0) - Math.min(cash.agents, 0)
    : 0;
  const totalOut = cash
    ? cash.toCustomers + cash.toShop + Math.max(cash.agents, 0) - Math.min(cash.adjusted, 0)
    : 0;

  return (
    <div>
      <PageHeader
        title={t('nav.cashMfs')}
        actions={
          <>
            <DatePicker
              value={day}
              max={today}
              onChange={(d) => d && setDay(d)}
              aria-label={t('common.date')}
            />
            <Button variant="outline" onClick={() => setMode('toMfs')}>
              <ArrowDownLeft className="size-5" aria-hidden />
              {t('mfsCash.bring')}
            </Button>
            <Button variant="outline" onClick={() => setMode('toShop')}>
              <ArrowUpRight className="size-5" aria-hidden />
              {t('mfsCash.give')}
            </Button>
            <Button onClick={() => setMode('count')}>
              <Scale className="size-5" aria-hidden />
              {t('cash.reconcile')}
            </Button>
          </>
        }
      />
      <section className="grid grid-cols-4 gap-4">
        {stat(Wallet, 'bg-raised text-muted', t('cash.opening'), cash?.opening ?? 0)}
        {stat(
          ArrowDownLeft,
          'bg-success/10 text-success',
          t('cash.totalIn'),
          totalIn,
          'text-success',
        )}
        {stat(
          ArrowUpRight,
          'bg-danger/10 text-danger',
          t('cash.totalOut'),
          totalOut,
          totalOut > 0 ? 'text-danger' : '',
        )}
        {stat(
          Banknote,
          'bg-accent/10 text-accent',
          t('cash.closing'),
          cash?.closing ?? 0,
          (cash?.closing ?? 0) < 0 ? 'text-danger' : '',
        )}
      </section>

      <section className={cn(card, 'mt-4')}>
        <h2 className="flex items-center gap-2 border-b border-line px-5 py-3 font-semibold">
          <ArrowLeftRight className="size-5 text-muted" aria-hidden />
          {t('mfsCash.dayTitle')}
        </h2>
        <ul>
          {rows.map(([label, amount, kind]) => (
            <li
              key={label}
              className="flex items-center justify-between gap-3 border-b border-line px-5 py-3 last:border-b-0"
            >
              <span className={amount === 0 ? 'text-muted' : ''}>{t(label)}</span>
              <MoneyText
                paisa={kind === 'out' ? -amount : amount}
                className={cn(
                  'font-medium tabular-nums',
                  amount === 0
                    ? 'text-subtle'
                    : (kind === 'out' ? -amount : amount) > 0
                      ? 'text-success'
                      : 'text-danger',
                )}
              />
            </li>
          ))}
        </ul>
      </section>
      {day === today && (
        <p className="mt-3 text-sm text-muted">
          {t('mfsCash.now')} <MoneyText paisa={balance} className="font-semibold text-ink" />
        </p>
      )}

      <FormDialog
        open={!!mode}
        onOpenChange={(open) => !open && setMode(null)}
        title={mode ? t(`mfsCash.title.${mode}`) : ''}
      >
        {mode && <MoneyForm mode={mode} balance={balance} onClose={() => setMode(null)} />}
      </FormDialog>
    </div>
  );
}

/** "মোট ক্যাশ": the two drawers side by side and their total. */
export function TotalCashPage() {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const today = todayDhaka();
  const [day, setDay] = useState(today);
  const { data: shop } = useQuery({
    queryKey: ['cash', day],
    queryFn: () => getDayCash(ctx.db, day),
  });
  const { data: mfs } = useQuery({
    queryKey: ['mfs', 'cash', 'day', day],
    queryFn: () => getMfsDayCash(ctx.db, day),
  });
  const drawers: [string, string, number, number][] = [
    ['nav.cashShop', '/cash/shop', shop?.opening ?? 0, shop?.closing ?? 0],
    ['nav.cashMfs', '/cash/mfs', mfs?.opening ?? 0, mfs?.closing ?? 0],
  ];
  const opening = drawers.reduce((s, d) => s + d[2], 0);
  const closing = drawers.reduce((s, d) => s + d[3], 0);

  return (
    <div>
      <PageHeader
        title={t('nav.cashTotal')}
        actions={
          <DatePicker
            value={day}
            max={today}
            onChange={(d) => d && setDay(d)}
            aria-label={t('common.date')}
          />
        }
      />
      <section className={cn(card, 'flex items-center gap-5 p-6')}>
        <span className="flex size-14 shrink-0 items-center justify-center rounded-2xl bg-accent/10 text-accent">
          <Banknote className="size-7" strokeWidth={1.75} aria-hidden />
        </span>
        <div>
          <p className="text-muted">{t('totalCash.closing')}</p>
          <MoneyText
            paisa={closing}
            className={cn('text-4xl font-semibold', closing < 0 && 'text-danger')}
          />
        </div>
        <p className="ml-auto text-right text-muted">
          {t('cash.opening')}
          <MoneyText paisa={opening} className="block text-xl font-medium text-ink" />
        </p>
      </section>

      <section className={cn(card, 'mt-4 overflow-hidden')}>
        <table className="w-full">
          <thead>
            <tr className="border-b border-line bg-raised text-left text-sm text-muted">
              <th className="px-5 py-3 font-medium">{t('totalCash.drawer')}</th>
              <th className="px-5 py-3 text-right font-medium">{t('cash.opening')}</th>
              <th className="px-5 py-3 text-right font-medium">{t('totalCash.change')}</th>
              <th className="px-5 py-3 text-right font-medium">{t('cash.closing')}</th>
            </tr>
          </thead>
          <tbody>
            {drawers.map(([label, to, open, close]) => (
              <tr key={to} className="border-b border-line">
                <td className="px-5 py-3">
                  <a href={`#${to}`} className="font-medium text-accent hover:underline">
                    {t(label)}
                  </a>
                </td>
                <td className="px-5 py-3 text-right">
                  <MoneyText paisa={open} />
                </td>
                <td className="px-5 py-3 text-right">
                  <MoneyText
                    paisa={close - open}
                    className={
                      close - open > 0
                        ? 'text-success'
                        : close - open < 0
                          ? 'text-danger'
                          : 'text-subtle'
                    }
                  />
                </td>
                <td className="px-5 py-3 text-right">
                  <MoneyText paisa={close} className="font-semibold" />
                </td>
              </tr>
            ))}
            <tr className="bg-raised font-semibold">
              <td className="px-5 py-3">{t('term.total')}</td>
              <td className="px-5 py-3 text-right">
                <MoneyText paisa={opening} />
              </td>
              <td className="px-5 py-3 text-right">
                <MoneyText paisa={closing - opening} />
              </td>
              <td className="px-5 py-3 text-right">
                <MoneyText paisa={closing} />
              </td>
            </tr>
          </tbody>
        </table>
      </section>
      <p className="mt-3 text-sm text-muted">{t('totalCash.note')}</p>
    </div>
  );
}
