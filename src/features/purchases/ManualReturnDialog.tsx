import { useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { useDeferredValue, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useApp } from '@/app/appContext';
import { useSettings } from '@/app/settingsContext';
import { useSave } from '@/app/useSave';
import { Button } from '@/components/ui/button';
import { FormActions, FormDialog } from '@/components/ui/dialog';
import { SelectField, TextField } from '@/components/ui/field';
import { MoneyText, QtyText } from '@/components/values';
import { listBatches, type ProductListRow, searchProducts } from '@/db/repos/productsRepo';
import { RETURN_REASONS, type ReturnReason, returnToCompany } from '@/db/repos/purchasesRepo';
import { formatMonthYear, todayDhaka } from '@/domain/dates';
import { parseIntLoose } from '@/domain/digits';
import { mulDiv } from '@/domain/money';
import { toBaseUnits } from '@/domain/qty';
import { cn } from '@/lib/cn';
import { useUnitLabel } from '../products/units';

function Body({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { settings } = useSettings();
  const { save, saving } = useSave();
  const unitLabel = useUnitLabel();
  const today = todayDhaka();
  const [search, setSearch] = useState('');
  const [product, setProduct] = useState<ProductListRow | null>(null);
  const [batchId, setBatchId] = useState('');
  const [packs, setPacks] = useState('');
  const [loose, setLoose] = useState('');
  const [reason, setReason] = useState<ReturnReason>('expired');
  const [note, setNote] = useState('');
  const term = useDeferredValue(search);

  const { data: results = [] } = useQuery({
    queryKey: ['pos-search', term],
    queryFn: () => searchProducts(ctx.db, term),
    enabled: !product && term.trim().length > 0,
  });
  // Only batches that still have stock can be sent back.
  const { data: batches = [] } = useQuery({
    queryKey: ['product', product?.id, 'batches'],
    queryFn: async () =>
      product ? (await listBatches(ctx.db, product.id)).filter((b) => b.qty > 0) : [],
    enabled: !!product,
  });
  const batch =
    batches.find((b) => b.batch_id === batchId) ?? (batches.length === 1 ? batches[0] : undefined);

  const hasPack = !!product && product.units_per_pack > 1 && !!product.pack_unit;
  const p = parseIntLoose(packs || '0');
  const l = parseIntLoose(loose || '0');
  const qty =
    p === null || l === null || !batch ? 0 : hasPack ? toBaseUnits(p, l, batch.units_per_pack) : p;
  const tooMuch = !!batch && qty > batch.qty;
  const bad = p === null || l === null || tooMuch;
  const value =
    batch && qty > 0 && !bad ? mulDiv(qty, batch.purchase_price_per_pack, batch.units_per_pack) : 0;

  if (!product) {
    return (
      <div>
        <p className="mb-3 text-muted">{t('returns.manualHelp')}</p>
        <TextField
          label={t('term.products')}
          autoFocus
          placeholder={t('purchases.searchPlaceholder')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {search.trim() && (
          <ul className="mt-2 max-h-72 overflow-y-auto rounded-lg border border-line">
            {results.length === 0 && (
              <li className="px-4 py-3 text-muted">{t('common.nothingFound')}</li>
            )}
            {results.map((r) => (
              <li key={r.id} className="border-b border-line last:border-b-0">
                <button
                  type="button"
                  disabled={r.stock_qty <= 0}
                  onClick={() => setProduct(r)}
                  className="flex w-full items-center gap-4 px-4 py-2 text-left hover:bg-raised disabled:opacity-50"
                >
                  <span className="min-w-0 flex-1">
                    <span className="font-medium">{r.name}</span>
                    {r.strength && <span className="ml-2 text-muted">{r.strength}</span>}
                    <span className="ml-3 text-sm text-muted">
                      {r.company_name ?? t('products.noCompany')}
                    </span>
                  </span>
                  <QtyText
                    qty={r.stock_qty}
                    unitsPerPack={r.units_per_pack}
                    baseUnit={r.base_unit}
                    packUnit={r.pack_unit}
                    className="text-muted"
                  />
                </button>
              </li>
            ))}
          </ul>
        )}
        <FormActions>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
        </FormActions>
      </div>
    );
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!batch || bad || qty <= 0) return;
        void save(
          () => returnToCompany(ctx, { batchId: batch.batch_id, qty, reason, note }),
          'stock.returned',
        ).then((ok) => ok && onClose());
      }}
    >
      <div className="mb-4 flex items-center gap-3 rounded-lg bg-raised px-4 py-3">
        <div className="min-w-0 flex-1">
          <p className="font-medium">
            {product.name}
            {product.strength && (
              <span className="ml-2 font-normal text-muted">{product.strength}</span>
            )}
          </p>
          <p className={cn('text-sm', product.company_name ? 'text-muted' : 'text-danger')}>
            {product.company_name ?? t('errors.noCompany')}
          </p>
        </div>
        <Button
          variant="ghost"
          aria-label={t('returns.changeProduct')}
          title={t('returns.changeProduct')}
          onClick={() => {
            setProduct(null);
            setBatchId('');
          }}
        >
          <X className="size-4" aria-hidden />
        </Button>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <SelectField
          className="col-span-2"
          label={t('term.batch')}
          value={batch?.batch_id ?? ''}
          onChange={(e) => setBatchId(e.target.value)}
        >
          {batches.length !== 1 && <option value="">{t('returns.pickBatch')}</option>}
          {batches.map((b) => (
            <option key={b.batch_id} value={b.batch_id}>
              {[
                b.batch_no ?? '—',
                b.expiry_date && formatMonthYear(b.expiry_date, settings.digits),
                b.expiry_date && b.expiry_date < today ? t('term.expired') : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </option>
          ))}
        </SelectField>
        <TextField
          label={t('stock.qtyIn', {
            unit: unitLabel(hasPack ? product.pack_unit : product.base_unit),
          })}
          required
          inputMode="numeric"
          value={packs}
          onChange={(e) => setPacks(e.target.value)}
          error={tooMuch ? 'errors.insufficientStock' : p === null ? 'errors.badNumber' : undefined}
          hint={
            batch
              ? `${t('stock.currentQty')}: ${batch.qty} ${unitLabel(product.base_unit)}`
              : undefined
          }
        />
        {hasPack && (
          <TextField
            label={t('stock.qtyIn', { unit: unitLabel(product.base_unit) })}
            inputMode="numeric"
            value={loose}
            onChange={(e) => setLoose(e.target.value)}
            error={l === null ? 'errors.badNumber' : undefined}
          />
        )}
        <SelectField
          label={t('returns.reason')}
          value={reason}
          onChange={(e) => setReason(e.target.value as ReturnReason)}
        >
          {RETURN_REASONS.map((r) => (
            <option key={r} value={r}>
              {t(`returns.reasons.${r}`)}
            </option>
          ))}
        </SelectField>
        <TextField
          label={t('common.note')}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
      <p className="mt-4 flex items-center justify-between rounded-lg bg-raised px-4 py-3">
        <span className="text-muted">{t('returns.value')}</span>
        <MoneyText paisa={value} className="text-xl font-semibold" />
      </p>
      <FormActions>
        <Button variant="outline" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" disabled={saving || !batch || bad || qty <= 0 || !product.company_id}>
          {t('stock.returnToCompany')}
        </Button>
      </FormActions>
    </form>
  );
}

/** "নতুন ফেরত": record goods going back to a company straight from the returns list. */
export function ManualReturnDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  return (
    <FormDialog open={open} onOpenChange={onOpenChange} title={t('returns.new')}>
      {open && <Body onClose={() => onOpenChange(false)} />}
    </FormDialog>
  );
}
