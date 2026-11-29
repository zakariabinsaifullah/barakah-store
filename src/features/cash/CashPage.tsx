import { useQuery } from '@tanstack/react-query';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Banknote,
  ChevronLeft,
  ChevronRight,
  type LucideIcon,
  Plus,
  Scale,
  Trash2,
  Wallet,
} from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useApp } from '@/app/appContext';
import { useSettings } from '@/app/settingsContext';
import { useSave } from '@/app/useSave';
import { EmptyState } from '@/components/EmptyState';
import { PageHeader } from '@/components/PageHeader';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Button } from '@/components/ui/button';
import { DatePicker } from '@/components/ui/date-picker';
import { FormActions, FormDialog } from '@/components/ui/dialog';
import { TextField } from '@/components/ui/field';
import { MoneyText } from '@/components/values';
import {
  addCashEntry,
  type CashEntryRow,
  type CashEntryType,
  getDayCash,
  listCashCategories,
  listCashEntries,
  removeCashEntry,
  setOpeningCash,
} from '@/db/repos/cashRepo';
import { addDays, todayDhaka } from '@/domain/dates';
import { withDigits } from '@/domain/digits';
import { formatTaka, paisaToInput, toPaisa } from '@/domain/money';
import { cn } from '@/lib/cn';
import { DeleteDialog } from '@/components/DeleteDialog';

const TYPES: CashEntryType[] = ['expense', 'income', 'owner_withdraw', 'owner_deposit'];
/** Suggested when the owner has typed no categories yet. */
const SEED: Record<CashEntryType, string[]> = {
  expense: [
    'cash.seed.rent',
    'cash.seed.electricity',
    'cash.seed.salary',
    'cash.seed.transport',
    'cash.seed.tea',
    'cash.seed.other',
  ],
  income: ['cash.seed.other'],
  owner_withdraw: ['cash.seed.owner'],
  owner_deposit: ['cash.seed.owner'],
};
const card = 'rounded-xl border border-line bg-surface shadow-card';

function EntryForm({ type, onClose }: { type: CashEntryType; onClose: () => void }) {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { save, saving } = useSave();
  const owner = type === 'owner_withdraw' || type === 'owner_deposit';
  const [category, setCategory] = useState(owner ? t('cash.seed.owner') : '');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const { data: used = [] } = useQuery({
    queryKey: ['cash-categories'],
    queryFn: () => listCashCategories(ctx.db),
  });
  const suggestions = [...new Set([...SEED[type].map((k) => t(k)), ...used])];
  const paisa = toPaisa(amount);
  const bad = paisa === null || paisa <= 0;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (bad || !category.trim()) return;
        void save(() => addCashEntry(ctx, { type, category, amount: paisa, note })).then(
          (ok) => ok && onClose(),
        );
      }}
    >
      <div className="grid grid-cols-2 gap-4">
        <TextField
          label={t('cash.category')}
          required
          autoFocus={!owner}
          list="cash-categories"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
        />
        <datalist id="cash-categories">
          {suggestions.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
        <TextField
          label={t('ledger.amount')}
          required
          autoFocus={owner}
          inputMode="decimal"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          error={amount && bad ? 'errors.badAmount' : undefined}
        />
        <TextField
          className="col-span-2"
          label={t('common.note')}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
      <FormActions>
        <Button variant="outline" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" disabled={saving || bad || !category.trim()}>
          {t('common.save')}
        </Button>
      </FormActions>
    </form>
  );
}

function OpeningForm({ day, onClose }: { day: string; onClose: () => void }) {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { save, saving } = useSave();
  const [amount, setAmount] = useState('');
  const paisa = toPaisa(amount);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (paisa === null) return;
        void save(() => setOpeningCash(ctx.db, day, paisa)).then((ok) => ok && onClose());
      }}
    >
      <p className="mb-4 text-muted">{t('cash.openingHelp')}</p>
      <TextField
        label={t('cash.opening')}
        required
        autoFocus
        inputMode="decimal"
        value={amount}
        onChange={(e) => setAmount(e.target.value)}
        error={amount && paisa === null ? 'errors.badAmount' : undefined}
      />
      <FormActions>
        <Button variant="outline" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" disabled={saving || paisa === null}>
          {t('common.save')}
        </Button>
      </FormActions>
    </form>
  );
}

export function CashPage() {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { settings } = useSettings();
  const { save } = useSave();
  const today = todayDhaka();
  const [day, setDay] = useState(today);
  const [adding, setAdding] = useState<CashEntryType | null>(null);
  const [opening, setOpening] = useState(false);
  const [removing, setRemoving] = useState<CashEntryRow | null>(null);
  const [counted, setCounted] = useState('');
  const [savingDiff, setSavingDiff] = useState(false);

  const { data: cash } = useQuery({
    queryKey: ['cash', day],
    queryFn: () => getDayCash(ctx.db, day),
  });
  const { data: entries = [] } = useQuery({
    queryKey: ['cash', day, 'entries'],
    queryFn: () => listCashEntries(ctx.db, day),
  });
  const f = cash?.flow;
  const countedPaisa = counted.trim() ? toPaisa(counted) : null;
  const difference = countedPaisa !== null && cash ? countedPaisa - cash.closing : null;

  const totalIn = f
    ? f.cashSales + f.dueCollected + f.income + f.ownerDeposit + f.fromMfs + f.rechargeIn
    : 0;
  const totalOut = f
    ? f.paidToCompanies + f.expenses + f.ownerWithdraw + f.refunds + f.toMfs + f.rechargeOut
    : 0;
  const isToday = day === today;

  const stat = (
    Icon: LucideIcon,
    tone: string,
    label: ReactNode,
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
  /** One line of the breakdown with a bar showing its share of the total. */
  const line = (label: string, amount: number, total: number, bar: string) => (
    <li className="px-5 py-2.5">
      <div className="flex items-center justify-between gap-3">
        <span className={amount > 0 ? '' : 'text-muted'}>{label}</span>
        <MoneyText
          paisa={amount}
          className={cn('tabular-nums', amount > 0 ? 'font-medium' : 'text-subtle')}
        />
      </div>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-raised">
        <div
          className={cn('h-full rounded-full', bar)}
          style={{ width: `${total > 0 ? (amount / total) * 100 : 0}%` }}
        />
      </div>
    </li>
  );

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title={t('nav.cashShop')}
        actions={
          <>
            {/* Day picker: one day back, the date, one day forward, and back to today. */}
            <div className="flex items-center gap-1 rounded-lg border border-line bg-surface p-1">
              <button
                type="button"
                onClick={() => setDay(addDays(day, -1))}
                aria-label={t('cash.prevDay')}
                title={t('cash.prevDay')}
                className="flex size-8 items-center justify-center rounded-md text-muted hover:bg-raised hover:text-ink"
              >
                <ChevronLeft className="size-5" aria-hidden />
              </button>
              <DatePicker
                variant="plain"
                value={day}
                max={today}
                onChange={(d) => d && setDay(d)}
                aria-label={t('common.date')}
                className="h-8 min-w-44 justify-center"
              />
              <button
                type="button"
                disabled={isToday}
                onClick={() => setDay(addDays(day, 1))}
                aria-label={t('cash.nextDay')}
                title={t('cash.nextDay')}
                className="flex size-8 items-center justify-center rounded-md text-muted hover:bg-raised hover:text-ink disabled:opacity-40"
              >
                <ChevronRight className="size-5" aria-hidden />
              </button>
            </div>
            {!isToday && (
              <Button variant="outline" onClick={() => setDay(today)}>
                {t('sales.rangeToday')}
              </Button>
            )}
            {TYPES.map((type) => (
              <Button
                key={type}
                variant={type === 'expense' ? 'primary' : 'outline'}
                onClick={() => setAdding(type)}
              >
                <Plus className="size-5" aria-hidden />
                {t(`cash.type.${type}`)}
              </Button>
            ))}
          </>
        }
      />

      <section className="grid grid-cols-4 gap-4">
        {stat(
          Wallet,
          'bg-raised text-muted',
          <>
            {t('cash.opening')}
            <button
              type="button"
              className="ml-2 text-accent underline"
              onClick={() => setOpening(true)}
            >
              {t('cash.change')}
            </button>
          </>,
          cash?.opening ?? 0,
        )}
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
        {stat(Banknote, 'bg-accent/10 text-accent', t('cash.closing'), cash?.closing ?? 0)}
      </section>

      <div className="mt-4 grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_22rem] gap-4">
        <div className="flex min-h-0 flex-col gap-4">
          <div className="grid grid-cols-2 gap-4">
            <section className={card}>
              <h2 className="flex items-center gap-2 border-b border-line px-5 py-3 font-semibold">
                <ArrowDownLeft className="size-5 text-success" aria-hidden />
                {t('cash.inTitle')}
              </h2>
              <ul>
                {line(t('cash.cashSales'), f?.cashSales ?? 0, totalIn, 'bg-success')}
                {line(t('cash.dueCollected'), f?.dueCollected ?? 0, totalIn, 'bg-success')}
                {line(t('cash.type.income'), f?.income ?? 0, totalIn, 'bg-success')}
                {line(t('cash.type.owner_deposit'), f?.ownerDeposit ?? 0, totalIn, 'bg-success')}
                {line(t('cash.rechargeIn'), f?.rechargeIn ?? 0, totalIn, 'bg-success')}
                {line(t('cash.fromMfs'), f?.fromMfs ?? 0, totalIn, 'bg-success')}
              </ul>
            </section>
            <section className={card}>
              <h2 className="flex items-center gap-2 border-b border-line px-5 py-3 font-semibold">
                <ArrowUpRight className="size-5 text-danger" aria-hidden />
                {t('cash.outTitle')}
              </h2>
              <ul>
                {line(t('cash.paidToCompanies'), f?.paidToCompanies ?? 0, totalOut, 'bg-danger')}
                {line(t('cash.type.expense'), f?.expenses ?? 0, totalOut, 'bg-danger')}
                {line(t('cash.type.owner_withdraw'), f?.ownerWithdraw ?? 0, totalOut, 'bg-danger')}
                {line(t('cash.refunds'), f?.refunds ?? 0, totalOut, 'bg-danger')}
                {line(t('cash.rechargeOut'), f?.rechargeOut ?? 0, totalOut, 'bg-danger')}
                {line(t('cash.toMfs'), f?.toMfs ?? 0, totalOut, 'bg-danger')}
              </ul>
            </section>
          </div>

          <section className={cn(card, 'flex min-h-48 flex-1 flex-col overflow-hidden')}>
            <h2 className="border-b border-line px-5 py-3 font-semibold">{t('cash.entries')}</h2>
            {entries.length === 0 ? (
              <EmptyState icon={Wallet} title={t('cash.empty')} help={t('cash.emptyHelp')} />
            ) : (
              <ul className="min-h-0 flex-1 overflow-y-auto">
                {entries.map((e) => {
                  const out =
                    e.entry_type === 'expense' ||
                    e.entry_type === 'owner_withdraw' ||
                    e.entry_type === 'sale_refund';
                  const Icon = out ? ArrowUpRight : ArrowDownLeft;
                  return (
                    <li
                      key={e.id}
                      className="flex items-center gap-4 border-b border-line px-5 py-2.5 last:border-b-0 hover:bg-raised"
                    >
                      <span
                        className={cn(
                          'flex size-9 shrink-0 items-center justify-center rounded-lg',
                          out ? 'bg-danger/10 text-danger' : 'bg-success/10 text-success',
                        )}
                      >
                        <Icon className="size-4.5" aria-hidden />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="font-medium">
                          {e.entry_type === 'sale_refund' ? t('cash.refunds') : e.category}
                        </span>
                        <span className="block text-sm text-muted">
                          {withDigits(e.entry_at.slice(11, 16), settings.digits)}
                          {e.entry_type !== 'sale_refund' && ` · ${t(`cash.type.${e.entry_type}`)}`}
                          {e.note && ` · ${e.note}`}
                        </span>
                      </span>
                      <span
                        className={cn(
                          'text-lg font-semibold tabular-nums',
                          out ? 'text-danger' : 'text-success',
                        )}
                      >
                        {out ? '−' : '+'}
                        <MoneyText paisa={e.amount} />
                      </span>
                      <button
                        type="button"
                        disabled={e.entry_type === 'sale_refund'}
                        onClick={() => setRemoving(e)}
                        aria-label={t('common.delete')}
                        title={t('common.delete')}
                        className="flex size-9 items-center justify-center rounded-lg text-muted hover:bg-surface hover:text-danger disabled:invisible"
                      >
                        <Trash2 className="size-4" aria-hidden />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>

        {/* ───────── ক্যাশ মিলান: count the drawer and compare ───────── */}
        <section className={cn(card, 'flex flex-col self-start p-5')}>
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <Scale className="size-5 text-accent" aria-hidden />
            {t('cash.reconcile')}
          </h2>
          <p className="mt-1 text-sm text-muted">{t('cash.reconcileHelp')}</p>
          <dl className="mt-4 space-y-2">
            <div className="flex items-center justify-between gap-3">
              <dt className="text-muted">{t('cash.closing')}</dt>
              <dd>
                <MoneyText paisa={cash?.closing ?? 0} className="font-semibold" />
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt>
                <label htmlFor="cash-counted" className="text-muted">
                  {t('cash.counted')}
                </label>
              </dt>
              <dd>
                <input
                  id="cash-counted"
                  type="text"
                  inputMode="decimal"
                  value={counted}
                  onChange={(e) => setCounted(e.target.value)}
                  placeholder={paisaToInput(cash?.closing ?? 0, settings.digits)}
                  className={cn(
                    'h-11 w-40 rounded-lg border border-line-strong bg-surface px-3 text-right text-lg tabular-nums placeholder:text-subtle',
                    counted.trim() && countedPaisa === null && 'border-danger',
                  )}
                />
              </dd>
            </div>
          </dl>
          <div
            role="status"
            className={cn(
              'mt-4 rounded-lg px-4 py-3 text-center',
              difference === null
                ? 'bg-raised text-muted'
                : difference === 0
                  ? 'bg-success/10 text-success'
                  : 'bg-danger/10 text-danger',
            )}
          >
            {difference === null ? (
              t('cash.reconcileWaiting')
            ) : difference === 0 ? (
              <span className="font-semibold">{t('cash.matches')}</span>
            ) : (
              <>
                <span className="block text-sm">
                  {t(difference > 0 ? 'cash.over' : 'cash.short')}
                </span>
                <MoneyText paisa={Math.abs(difference)} className="text-2xl font-bold" />
              </>
            )}
          </div>
          {/* Writing the difference into the book keeps a record of every shortage, and the
              book then starts tomorrow from what is really in the drawer. */}
          {isToday && difference !== null && difference !== 0 && (
            <Button variant="outline" className="mt-3" onClick={() => setSavingDiff(true)}>
              {t('cash.saveDifference')}
            </Button>
          )}
        </section>
      </div>

      <FormDialog
        open={!!adding}
        onOpenChange={(o) => !o && setAdding(null)}
        title={adding ? t(`cash.type.${adding}`) : ''}
      >
        {adding && <EntryForm type={adding} onClose={() => setAdding(null)} />}
      </FormDialog>
      <FormDialog open={opening} onOpenChange={setOpening} title={t('cash.setOpening')}>
        {opening && <OpeningForm day={day} onClose={() => setOpening(false)} />}
      </FormDialog>
      <DeleteDialog
        open={!!removing}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={t('cash.removeTitle')}
        name={removing?.category}
        description={t('cash.removeBody', { name: removing?.category ?? '' })}
        onConfirm={() => {
          if (removing) void save(() => removeCashEntry(ctx, removing.id), 'common.deleted');
        }}
      />
      <ConfirmDialog
        open={savingDiff}
        onOpenChange={setSavingDiff}
        title={t('cash.saveDifference')}
        description={t(
          (difference ?? 0) > 0 ? 'cash.saveDifferenceOver' : 'cash.saveDifferenceShort',
          { amount: formatTaka(Math.abs(difference ?? 0), settings.digits) },
        )}
        onConfirm={() => {
          if (!difference) return;
          void save(() =>
            addCashEntry(ctx, {
              type: difference > 0 ? 'income' : 'expense',
              category: t(difference > 0 ? 'cash.overCategory' : 'cash.shortCategory'),
              amount: Math.abs(difference),
              note: t('cash.reconcile'),
            }),
          ).then((ok) => ok && setCounted(''));
        }}
      />
    </div>
  );
}
