import { useQuery } from '@tanstack/react-query';
import { ClipboardCheck, Save } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { useApp } from '@/app/appContext';
import { useSettings } from '@/app/settingsContext';
import { useSave } from '@/app/useSave';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { EmptyState } from '@/components/EmptyState';
import { PageHeader } from '@/components/PageHeader';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/select';
import { QtyText } from '@/components/values';
import { listCompanies } from '@/db/repos/companiesRepo';
import { applyStockCount, listCountSheet, listRacks } from '@/db/repos/productsRepo';
import type { ProductKind } from '@/db/schema';
import { formatMonthYear } from '@/domain/dates';
import { parseIntLoose, withDigits } from '@/domain/digits';
import { cn } from '@/lib/cn';
import { useUnitLabel } from './units';

const th = 'px-4 py-2.5 text-left text-sm font-medium text-muted first:pl-5 last:pr-5';
const td = 'px-4 py-2 first:pl-5 last:pr-5';

/** "স্টক মিলান": count a shelf or a company by hand and save only the differences. */
export function StockCountPage() {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { settings } = useSettings();
  const { save, saving } = useSave();
  const unitLabel = useUnitLabel();
  const [params] = useSearchParams();
  const kind = (params.get('kind') === 'variety' ? 'variety' : 'medicine') as ProductKind;
  const [companyId, setCompanyId] = useState('');
  const [rack, setRack] = useState('');
  const [counted, setCounted] = useState<Record<string, string>>({});
  const [confirm, setConfirm] = useState(false);

  const { data: companies = [] } = useQuery({
    queryKey: ['companies', '', false],
    queryFn: () => listCompanies(ctx.db),
  });
  const { data: racks = [] } = useQuery({ queryKey: ['racks'], queryFn: () => listRacks(ctx.db) });
  const { data: rows = [] } = useQuery({
    queryKey: ['count-sheet', kind, companyId, rack],
    queryFn: () =>
      listCountSheet(ctx.db, { kind, companyId: companyId || undefined, rack: rack || undefined }),
  });

  const changes = rows
    .map((r) => {
      const text = counted[r.batch_id]?.trim() ?? '';
      const n = text ? parseIntLoose(text) : null;
      return { row: r, typed: !!text, n, bad: !!text && n === null };
    })
    .filter((c) => c.typed);
  const anyBad = changes.some((c) => c.bad);
  const differing = changes.filter((c) => c.n !== null && c.n !== c.row.qty);

  const apply = async () => {
    const ok = await save(
      () =>
        applyStockCount(
          ctx,
          differing.map((c) => ({ batchId: c.row.batch_id, actualQty: c.n as number })),
        ),
      'count.saved',
    );
    if (ok) setCounted({});
  };

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        backTo={`/${kind}`}
        title={t('term.stockCount')}
        subtitle={t(`nav.${kind}`)}
        actions={
          <Button
            disabled={saving || anyBad || differing.length === 0}
            onClick={() => setConfirm(true)}
          >
            <Save className="size-5" aria-hidden />
            {t('count.save', { count: withDigits(String(differing.length), settings.digits) })}
          </Button>
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Select value={rack} onChange={(e) => setRack(e.target.value)} aria-label={t('term.rack')}>
          <option value="">{t('count.allRacks')}</option>
          {racks.map((r) => (
            <option key={r} value={r}>
              {withDigits(r, settings.digits)}
            </option>
          ))}
        </Select>
        <Select
          value={companyId}
          onChange={(e) => setCompanyId(e.target.value)}
          aria-label={t('term.company')}
        >
          <option value="">{t('products.allCompanies')}</option>
          {companies.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
        <span className="text-muted">{t('count.help')}</span>
      </div>
      <section className="min-h-0 flex-1 overflow-auto rounded-xl border border-line bg-surface shadow-card">
        {rows.length === 0 ? (
          <EmptyState icon={ClipboardCheck} title={t('count.empty')} help={t('count.emptyHelp')} />
        ) : (
          <table className="w-full">
            <thead className="sticky top-0 bg-raised">
              <tr>
                <th className={th}>{t('term.rack')}</th>
                <th className={th}>{t('term.products')}</th>
                <th className={th}>
                  {t('term.batch')} / {t('term.expiry')}
                </th>
                <th className={cn(th, 'text-right')}>{t('stock.currentQty')}</th>
                <th className={cn(th, 'w-56 text-right')}>{t('count.counted')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const change = changes.find((c) => c.row.batch_id === r.batch_id);
                const differs = !!change && change.n !== null && change.n !== r.qty;
                return (
                  <tr
                    key={r.batch_id}
                    className={cn('border-t border-line', differs && 'bg-warning/10')}
                  >
                    <td className={cn(td, 'text-muted')}>
                      {r.rack ? withDigits(r.rack, settings.digits) : '—'}
                    </td>
                    <td className={td}>
                      <span className="font-medium">{r.name}</span>
                      {r.strength && <span className="ml-2 text-muted">{r.strength}</span>}
                    </td>
                    <td className={cn(td, 'text-muted')}>
                      {r.batch_no ?? '—'}
                      {r.expiry_date && ` · ${formatMonthYear(r.expiry_date, settings.digits)}`}
                    </td>
                    <td className={cn(td, 'text-right')}>
                      <QtyText
                        qty={r.qty}
                        unitsPerPack={r.units_per_pack}
                        baseUnit={r.base_unit}
                        packUnit={r.pack_unit}
                      />
                    </td>
                    <td className={td}>
                      <div className="flex items-center justify-end gap-2">
                        <input
                          type="text"
                          inputMode="numeric"
                          value={counted[r.batch_id] ?? ''}
                          onChange={(e) =>
                            setCounted((c) => ({ ...c, [r.batch_id]: e.target.value }))
                          }
                          placeholder={withDigits(String(r.qty), settings.digits)}
                          aria-label={t('count.counted')}
                          className={cn(
                            'h-10 w-24 rounded-lg border border-line-strong bg-surface px-2 text-right placeholder:text-subtle',
                            change?.bad && 'border-danger',
                          )}
                        />
                        <span className="w-12 text-sm text-muted">{unitLabel(r.base_unit)}</span>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={t('count.confirmTitle')}
        description={t('count.confirmBody', {
          count: withDigits(String(differing.length), settings.digits),
        })}
        onConfirm={() => void apply()}
      />
    </div>
  );
}
