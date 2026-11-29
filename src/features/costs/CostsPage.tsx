import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Landmark, Plus, Receipt, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useApp } from '@/app/appContext';
import { useSettings } from '@/app/settingsContext';
import { useSave } from '@/app/useSave';
import { DeleteDialog } from '@/components/DeleteDialog';
import { EmptyState } from '@/components/EmptyState';
import { PageHeader } from '@/components/PageHeader';
import { Button } from '@/components/ui/button';
import { DateField } from '@/components/ui/date-picker';
import { FormActions, FormDialog } from '@/components/ui/dialog';
import { CheckField, TextField } from '@/components/ui/field';
import { DateText, MoneyText } from '@/components/values';
import {
  addFixedCost,
  addMonthlyCost,
  type CostRow,
  type CostType,
  listCostNames,
  listFixedCosts,
  listMonthlyCosts,
  monthlyCostTotals,
  removeCost,
  shiftMonth,
  unpaidUsualCosts,
  type YearMonth,
} from '@/db/repos/costsRepo';
import { monthName, todayDhaka } from '@/domain/dates';
import { withDigits } from '@/domain/digits';
import { paisaToInput, toPaisa } from '@/domain/money';
import { cn } from '@/lib/cn';

const card = 'rounded-xl border border-line bg-surface shadow-card';
const th = 'px-4 py-2.5 text-left text-sm font-medium text-muted first:pl-5 last:pr-5';
const td = 'px-4 py-2.5 first:pl-5 last:pr-5';

/** Suggested names until the owner has typed their own. */
const SEED: Record<CostType, string[]> = {
  monthly: ['costs.seed.rent', 'costs.seed.electricity', 'costs.seed.internet'],
  fixed: [
    'costs.seed.deposit',
    'costs.seed.decoration',
    'costs.seed.wiring',
    'costs.seed.furniture',
    'costs.seed.other',
  ],
};

/** "নভেম্বর ২০২৬" */
function useMonthLabel() {
  const { settings } = useSettings();
  return (month: YearMonth) =>
    `${monthName(Number(month.slice(5, 7)), settings.language)} ${withDigits(month.slice(0, 4), settings.digits)}`;
}

function CostForm({
  type,
  month,
  start,
  onClose,
}: {
  type: CostType;
  /** The month the bill is for (monthly costs only). */
  month?: YearMonth;
  start?: { name: string; amount: number };
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { settings } = useSettings();
  const { save, saving } = useSave();
  const today = todayDhaka();
  const [name, setName] = useState(start?.name ?? '');
  const [amount, setAmount] = useState(start ? paisaToInput(start.amount, settings.digits) : '');
  const [paidOn, setPaidOn] = useState<string>(today);
  const [fromCash, setFromCash] = useState(true);
  const [note, setNote] = useState('');
  const { data: used = [] } = useQuery({
    queryKey: ['cost-names', type],
    queryFn: () => listCostNames(ctx.db, type),
  });
  const suggestions = [...new Set([...used, ...SEED[type].map((k) => t(k))])];
  const paisa = toPaisa(amount);
  const bad = paisa === null || paisa <= 0;
  const ready = !bad && !!name.trim() && !!paidOn;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready) return;
        void save(() =>
          type === 'monthly'
            ? addMonthlyCost(ctx, {
                name,
                amount: paisa,
                month: month ?? today.slice(0, 7),
                paidOn,
                fromCash,
                note,
              })
            : addFixedCost(ctx, { name, amount: paisa, paidOn, note }),
        ).then((ok) => ok && onClose());
      }}
    >
      <div className="grid grid-cols-2 gap-4">
        <TextField
          label={t('costs.name')}
          required
          autoFocus={!start}
          list={`cost-names-${type}`}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <datalist id={`cost-names-${type}`}>
          {suggestions.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
        <TextField
          label={t('ledger.amount')}
          required
          autoFocus={!!start}
          inputMode="decimal"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          error={amount && bad ? 'errors.badAmount' : undefined}
        />
        <DateField
          label={t('costs.paidOn')}
          required
          value={paidOn}
          max={today}
          onChange={setPaidOn}
        />
        <TextField
          label={t('common.note')}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        {type === 'monthly' && (
          <div className="col-span-2">
            <CheckField
              label={t('costs.fromCash')}
              checked={fromCash}
              onChange={(e) => setFromCash(e.target.checked)}
            />
            <p className="mt-1 text-sm text-subtle">
              {t(fromCash ? 'costs.fromCashHelp' : 'costs.notFromCashHelp')}
            </p>
          </div>
        )}
      </div>
      <FormActions>
        <Button variant="outline" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" disabled={saving || !ready}>
          {t('common.save')}
        </Button>
      </FormActions>
    </form>
  );
}

function RemoveCost({ cost, onClose }: { cost: CostRow | null; onClose: () => void }) {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { save } = useSave();
  return (
    <DeleteDialog
      open={!!cost}
      onOpenChange={(o) => !o && onClose()}
      title={t('costs.removeTitle')}
      name={cost?.name}
      description={t(cost?.cash_entry_id ? 'costs.removeBodyCash' : 'costs.removeBody')}
      onConfirm={() => {
        if (cost) void save(() => removeCost(ctx, cost.id), 'common.deleted');
      }}
    />
  );
}

/** "মাসিক খরচ": rent, electricity, internet… one row for each bill of each month. */
export function MonthlyCostsPage() {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const monthLabel = useMonthLabel();
  const thisMonth = todayDhaka().slice(0, 7);
  const [month, setMonth] = useState<YearMonth>(thisMonth);
  const [adding, setAdding] = useState<null | { name: string; amount: number } | 'new'>(null);
  const [removing, setRemoving] = useState<CostRow | null>(null);

  const { data: rows = [] } = useQuery({
    queryKey: ['costs', 'monthly', month],
    queryFn: () => listMonthlyCosts(ctx.db, month),
  });
  const { data: unpaid = [] } = useQuery({
    queryKey: ['costs', 'unpaid', month],
    queryFn: () => unpaidUsualCosts(ctx.db, month),
  });
  const { data: totals = [] } = useQuery({
    queryKey: ['costs', 'totals', thisMonth],
    queryFn: () => monthlyCostTotals(ctx.db, thisMonth),
  });
  const total = rows.reduce((n, r) => n + r.amount, 0);

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title={t('nav.costsMonthly')}
        subtitle={t('costs.monthlyHelp')}
        actions={
          <Button onClick={() => setAdding('new')}>
            <Plus className="size-5" aria-hidden />
            {t('costs.add')}
          </Button>
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className={cn(card, 'flex items-center')}>
          <button
            type="button"
            aria-label={t('costs.prevMonth')}
            title={t('costs.prevMonth')}
            onClick={() => setMonth((m) => shiftMonth(m, -1))}
            className="flex size-11 items-center justify-center rounded-l-xl text-muted hover:bg-raised hover:text-ink"
          >
            <ChevronLeft className="size-5" aria-hidden />
          </button>
          <span className="min-w-40 px-3 text-center text-lg font-semibold">
            {monthLabel(month)}
          </span>
          <button
            type="button"
            aria-label={t('costs.nextMonth')}
            title={t('costs.nextMonth')}
            onClick={() => setMonth((m) => shiftMonth(m, 1))}
            className="flex size-11 items-center justify-center rounded-r-xl text-muted hover:bg-raised hover:text-ink"
          >
            <ChevronRight className="size-5" aria-hidden />
          </button>
        </div>
        {month !== thisMonth && (
          <Button variant="outline" onClick={() => setMonth(thisMonth)}>
            {t('costs.thisMonth')}
          </Button>
        )}
        <span className="ml-auto text-muted">
          {t('costs.monthTotal')}{' '}
          <MoneyText paisa={total} className="text-2xl font-bold text-ink" />
        </span>
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_18rem] gap-4">
        <div className="flex min-h-0 flex-col gap-4">
          {unpaid.length > 0 && (
            <section className={cn(card, 'border-warning/40 bg-warning/5 p-4')}>
              <h2 className="font-semibold">{t('costs.unpaidTitle')}</h2>
              <ul className="mt-2 flex flex-wrap gap-2">
                {unpaid.map((u) => (
                  <li key={u.name}>
                    <Button variant="outline" onClick={() => setAdding(u)}>
                      {u.name} · <MoneyText paisa={u.amount} />
                      <Plus className="size-4" aria-hidden />
                    </Button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section className={cn(card, 'min-h-0 flex-1 overflow-auto')}>
            {rows.length === 0 ? (
              <EmptyState
                icon={Receipt}
                title={t('costs.emptyMonth')}
                help={t('costs.emptyHelp')}
              />
            ) : (
              <table className="w-full">
                <thead className="sticky top-0 bg-raised">
                  <tr>
                    <th className={th}>{t('costs.name')}</th>
                    <th className={th}>{t('costs.paidOn')}</th>
                    <th className={th}>{t('costs.paidHow')}</th>
                    <th className={th}>{t('common.note')}</th>
                    <th className={cn(th, 'text-right')}>{t('ledger.amount')}</th>
                    <th className={th} />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id} className="border-t border-line">
                      <td className={cn(td, 'font-medium')}>{r.name}</td>
                      <td className={td}>
                        <DateText date={r.paid_on} />
                      </td>
                      <td className={cn(td, 'text-muted')}>
                        {t(r.cash_entry_id ? 'costs.howCash' : 'costs.howOther')}
                      </td>
                      <td className={cn(td, 'text-muted')}>{r.note ?? ''}</td>
                      <td className={cn(td, 'text-right')}>
                        <MoneyText paisa={r.amount} className="font-semibold" />
                      </td>
                      <td className={cn(td, 'w-12')}>
                        <button
                          type="button"
                          title={t('common.delete')}
                          aria-label={t('common.delete')}
                          onClick={() => setRemoving(r)}
                          className="flex size-9 items-center justify-center rounded-lg text-muted hover:bg-raised hover:text-danger"
                        >
                          <Trash2 className="size-4" aria-hidden />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </div>

        <aside className={cn(card, 'self-start p-4')}>
          <h2 className="font-semibold">{t('costs.byMonth')}</h2>
          {totals.length === 0 ? (
            <p className="mt-2 text-sm text-muted">{t('costs.noHistory')}</p>
          ) : (
            <ul className="mt-2 space-y-1">
              {[...totals].reverse().map((m) => (
                <li key={m.month}>
                  <button
                    type="button"
                    onClick={() => setMonth(m.month)}
                    className={cn(
                      'flex w-full items-center justify-between gap-3 rounded-lg px-2 py-1.5 hover:bg-raised',
                      m.month === month && 'bg-raised font-semibold',
                    )}
                  >
                    <span>{monthLabel(m.month)}</span>
                    <MoneyText paisa={m.total} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </aside>
      </div>

      <FormDialog
        open={!!adding}
        onOpenChange={(o) => !o && setAdding(null)}
        title={`${t('costs.add')} · ${monthLabel(month)}`}
      >
        {adding && (
          <CostForm
            type="monthly"
            month={month}
            start={adding === 'new' ? undefined : adding}
            onClose={() => setAdding(null)}
          />
        )}
      </FormDialog>
      <RemoveCost cost={removing} onClose={() => setRemoving(null)} />
    </div>
  );
}

/** "স্থায়ী খরচ": money put into the shop once (deposit, decoration, wiring). A record only. */
export function FixedCostsPage() {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<CostRow | null>(null);
  const { data: rows = [] } = useQuery({
    queryKey: ['costs', 'fixed'],
    queryFn: () => listFixedCosts(ctx.db),
  });
  const total = rows.reduce((n, r) => n + r.amount, 0);

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title={t('nav.costsFixed')}
        subtitle={t('costs.fixedHelp')}
        actions={
          <Button onClick={() => setAdding(true)}>
            <Plus className="size-5" aria-hidden />
            {t('costs.add')}
          </Button>
        }
      />
      <div className="mb-4 text-muted">
        {t('costs.fixedTotal')} <MoneyText paisa={total} className="text-2xl font-bold text-ink" />
      </div>
      <section className={cn(card, 'min-h-0 flex-1 overflow-auto')}>
        {rows.length === 0 ? (
          <EmptyState icon={Landmark} title={t('costs.emptyFixed')} help={t('costs.fixedHelp')} />
        ) : (
          <table className="w-full">
            <thead className="sticky top-0 bg-raised">
              <tr>
                <th className={th}>{t('costs.name')}</th>
                <th className={th}>{t('common.date')}</th>
                <th className={th}>{t('common.note')}</th>
                <th className={cn(th, 'text-right')}>{t('ledger.amount')}</th>
                <th className={th} />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-line">
                  <td className={cn(td, 'font-medium')}>{r.name}</td>
                  <td className={td}>
                    <DateText date={r.paid_on} />
                  </td>
                  <td className={cn(td, 'text-muted')}>{r.note ?? ''}</td>
                  <td className={cn(td, 'text-right')}>
                    <MoneyText paisa={r.amount} className="font-semibold" />
                  </td>
                  <td className={cn(td, 'w-12')}>
                    <button
                      type="button"
                      title={t('common.delete')}
                      aria-label={t('common.delete')}
                      onClick={() => setRemoving(r)}
                      className="flex size-9 items-center justify-center rounded-lg text-muted hover:bg-raised hover:text-danger"
                    >
                      <Trash2 className="size-4" aria-hidden />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <FormDialog open={adding} onOpenChange={setAdding} title={t('costs.add')}>
        {adding && <CostForm type="fixed" onClose={() => setAdding(false)} />}
      </FormDialog>
      <RemoveCost cost={removing} onClose={() => setRemoving(null)} />
    </div>
  );
}
