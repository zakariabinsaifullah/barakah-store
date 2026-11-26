import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import { useApp } from '@/app/appContext';
import { useSettings } from '@/app/settingsContext';
import { useSave } from '@/app/useSave';
import { Button } from '@/components/ui/button';
import { FormActions, FormDialog } from '@/components/ui/dialog';
import { SelectField, TextField } from '@/components/ui/field';
import { QtyText } from '@/components/values';
import { addOpeningStock, adjustStock } from '@/db/repos/productsRepo';
import { RETURN_REASONS, returnToCompany } from '@/db/repos/purchasesRepo';
import type { BatchStockRow, ProductRow } from '@/db/schema';
import { formatMonthYear } from '@/domain/dates';
import { withDigits } from '@/domain/digits';
import { paisaToInput } from '@/domain/money';
import { toBaseUnits } from '@/domain/qty';
import { validate } from '@/lib/form';
import { money, optionalExpiry, optionalMoney, optionalText, wholeNumber } from '@/lib/validators';
import { useUnitLabel } from './units';

/** Packs + loose pieces inputs, shared by both dialogs. */
const qtyShape = { packs: wholeNumber({ empty: 0 }), loose: wholeNumber({ empty: 0 }) };

// ───────── opening stock ─────────

const openingSchema = z.object({
  batch_no: optionalText,
  expiry: optionalExpiry,
  ...qtyShape,
  cost: optionalMoney,
  mrp: money,
});
type OpeningValues = z.input<typeof openingSchema>;

interface OpeningProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  product: ProductRow;
}

function OpeningForm({ product, onOpenChange }: Omit<OpeningProps, 'open'>) {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { settings } = useSettings();
  const { save, saving } = useSave();
  const unitLabel = useUnitLabel();
  const hasPack = product.units_per_pack > 1 && !!product.pack_unit;
  const base = unitLabel(product.base_unit);
  const pack = hasPack ? unitLabel(product.pack_unit) : base;
  const taka = (p: number | null) => (p == null ? '' : paisaToInput(p, settings.digits));

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<OpeningValues>({
    defaultValues: {
      batch_no: '',
      expiry: '',
      packs: '',
      loose: '',
      cost: taka(product.purchase_price_per_pack),
      mrp: taka(product.mrp_per_pack),
    },
  });

  const onSubmit = handleSubmit(async (values) => {
    const data = validate(openingSchema, values, setError);
    if (!data) return;
    const qty = hasPack ? toBaseUnits(data.packs, data.loose, product.units_per_pack) : data.packs;
    if (qty <= 0) {
      setError('packs', { message: 'errors.badQty' });
      return;
    }
    if (product.track_expiry && !data.expiry) {
      setError('expiry', { message: 'errors.expiryRequired' });
      return;
    }
    const ok = await save(() =>
      addOpeningStock(ctx, {
        productId: product.id,
        batchNo: data.batch_no,
        expiryDate: data.expiry,
        qty,
        purchasePricePerPack: data.cost ?? 0,
        mrpPerPack: data.mrp,
      }),
    );
    if (ok) onOpenChange(false);
  });

  return (
    <form onSubmit={onSubmit} noValidate>
      <div className="grid grid-cols-2 gap-4">
        <TextField label={t('stock.batchNo')} autoFocus {...register('batch_no')} />
        <TextField
          label={t('term.expiry')}
          required={!!product.track_expiry}
          placeholder={withDigits('08/2027', settings.digits)}
          hint={t('stock.expiryHint')}
          error={errors.expiry?.message}
          {...register('expiry')}
        />
        <TextField
          label={t('stock.qtyIn', { unit: pack })}
          required
          inputMode="numeric"
          error={errors.packs?.message}
          {...register('packs')}
        />
        {hasPack && (
          <TextField
            label={t('stock.qtyIn', { unit: base })}
            inputMode="numeric"
            hint={t('stock.looseHint')}
            error={errors.loose?.message}
            {...register('loose')}
          />
        )}
        <TextField
          label={t('products.costPer', { unit: pack })}
          inputMode="decimal"
          error={errors.cost?.message}
          {...register('cost')}
        />
        <TextField
          label={t('products.mrpPer', { unit: pack })}
          required
          inputMode="decimal"
          error={errors.mrp?.message}
          {...register('mrp')}
        />
      </div>
      <FormActions>
        <Button variant="outline" onClick={() => onOpenChange(false)}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" disabled={saving}>
          {t('common.save')}
        </Button>
      </FormActions>
    </form>
  );
}

export function OpeningStockDialog({ open, onOpenChange, product }: OpeningProps) {
  const { t } = useTranslation();
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('stock.openingTitle')}
      description={product.name}
    >
      {open && <OpeningForm product={product} onOpenChange={onOpenChange} />}
    </FormDialog>
  );
}

// ───────── stock adjustment ─────────

const adjustSchema = z.object({
  reason: z.enum(['count', 'damage', 'lost']),
  ...qtyShape,
  note: optionalText,
});
type AdjustValues = z.input<typeof adjustSchema>;

interface AdjustProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  product: ProductRow;
  batch: BatchStockRow | null;
}

function AdjustForm({
  product,
  batch,
  onOpenChange,
}: {
  product: ProductRow;
  batch: BatchStockRow;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { settings } = useSettings();
  const { save, saving } = useSave();
  const unitLabel = useUnitLabel();
  const hasPack = batch.units_per_pack > 1 && !!product.pack_unit;
  const base = unitLabel(product.base_unit);
  const pack = hasPack ? unitLabel(product.pack_unit) : base;

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<AdjustValues>({ defaultValues: { reason: 'count', packs: '', loose: '', note: '' } });

  const onSubmit = handleSubmit(async (values) => {
    if (!values.packs.trim() && !values.loose.trim()) {
      setError('packs', { message: 'errors.required' });
      return;
    }
    const data = validate(adjustSchema, values, setError);
    if (!data) return;
    const actualQty = hasPack
      ? toBaseUnits(data.packs, data.loose, batch.units_per_pack)
      : data.packs;
    const ok = await save(() =>
      adjustStock(ctx, {
        batchId: batch.batch_id,
        actualQty,
        reason: data.reason,
        note: data.note,
      }),
    );
    if (ok) onOpenChange(false);
  });

  return (
    <form onSubmit={onSubmit} noValidate>
      <dl className="mb-4 grid grid-cols-3 gap-4 rounded-lg bg-raised px-4 py-3">
        <div>
          <dt className="text-sm text-muted">{t('term.batch')}</dt>
          <dd>{batch.batch_no ?? '—'}</dd>
        </div>
        <div>
          <dt className="text-sm text-muted">{t('term.expiry')}</dt>
          <dd>{batch.expiry_date ? formatMonthYear(batch.expiry_date, settings.digits) : '—'}</dd>
        </div>
        <div>
          <dt className="text-sm text-muted">{t('stock.currentQty')}</dt>
          <dd className="font-medium">
            <QtyText
              qty={batch.qty}
              unitsPerPack={batch.units_per_pack}
              baseUnit={product.base_unit}
              packUnit={product.pack_unit}
            />
          </dd>
        </div>
      </dl>
      <div className="grid grid-cols-2 gap-4">
        <SelectField className="col-span-2" label={t('stock.reason')} {...register('reason')}>
          <option value="count">{t('stock.reasonCount')}</option>
          <option value="damage">{t('stock.reasonDamage')}</option>
          <option value="lost">{t('stock.reasonLost')}</option>
        </SelectField>
        <TextField
          label={t('stock.actualIn', { unit: pack })}
          required
          autoFocus
          inputMode="numeric"
          hint={t('stock.actualHint')}
          error={errors.packs?.message}
          {...register('packs')}
        />
        {hasPack && (
          <TextField
            label={t('stock.actualIn', { unit: base })}
            inputMode="numeric"
            error={errors.loose?.message}
            {...register('loose')}
          />
        )}
        <TextField className="col-span-2" label={t('common.note')} {...register('note')} />
      </div>
      <FormActions>
        <Button variant="outline" onClick={() => onOpenChange(false)}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" disabled={saving}>
          {t('common.save')}
        </Button>
      </FormActions>
    </form>
  );
}

export function AdjustStockDialog({ open, onOpenChange, product, batch }: AdjustProps) {
  const { t } = useTranslation();
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('stock.adjustTitle')}
      description={product.name}
    >
      {open && batch && <AdjustForm product={product} batch={batch} onOpenChange={onOpenChange} />}
    </FormDialog>
  );
}

// ───────── return to company ─────────

const returnSchema = z.object({ ...qtyShape, reason: z.enum(RETURN_REASONS), note: optionalText });
type ReturnValues = z.input<typeof returnSchema>;

function ReturnForm({
  product,
  batch,
  onOpenChange,
}: {
  product: ProductRow;
  batch: BatchStockRow;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { save, saving } = useSave();
  const unitLabel = useUnitLabel();
  const hasPack = batch.units_per_pack > 1 && !!product.pack_unit;
  const base = unitLabel(product.base_unit);
  const pack = hasPack ? unitLabel(product.pack_unit) : base;
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<ReturnValues>({
    // Stock usually goes back from here because it expired.
    defaultValues: { packs: '', loose: '', reason: 'expired', note: '' },
  });

  const onSubmit = handleSubmit(async (values) => {
    const data = validate(returnSchema, values, setError);
    if (!data) return;
    const qty = hasPack ? toBaseUnits(data.packs, data.loose, batch.units_per_pack) : data.packs;
    if (qty <= 0 || qty > batch.qty) {
      setError('packs', { message: qty <= 0 ? 'errors.badQty' : 'errors.insufficientStock' });
      return;
    }
    const ok = await save(
      () =>
        returnToCompany(ctx, {
          batchId: batch.batch_id,
          qty,
          note: data.note,
          reason: data.reason,
        }),
      'stock.returned',
    );
    if (ok) onOpenChange(false);
  });

  return (
    <form onSubmit={onSubmit} noValidate>
      <p className="mb-4 text-muted">{t('stock.returnHelp')}</p>
      <p className="mb-4 rounded-lg bg-raised px-4 py-3">
        <span className="mr-2 text-muted">{t('stock.currentQty')}</span>
        <QtyText
          qty={batch.qty}
          unitsPerPack={batch.units_per_pack}
          baseUnit={product.base_unit}
          packUnit={product.pack_unit}
          className="font-medium"
        />
      </p>
      <div className="grid grid-cols-2 gap-4">
        <TextField
          label={t('stock.qtyIn', { unit: pack })}
          required
          autoFocus
          inputMode="numeric"
          error={errors.packs?.message}
          {...register('packs')}
        />
        {hasPack && (
          <TextField
            label={t('stock.qtyIn', { unit: base })}
            inputMode="numeric"
            error={errors.loose?.message}
            {...register('loose')}
          />
        )}
        <SelectField className="col-span-2" label={t('returns.reason')} {...register('reason')}>
          {RETURN_REASONS.map((r) => (
            <option key={r} value={r}>
              {t(`returns.reasons.${r}`)}
            </option>
          ))}
        </SelectField>
        <TextField className="col-span-2" label={t('common.note')} {...register('note')} />
      </div>
      <FormActions>
        <Button variant="outline" onClick={() => onOpenChange(false)}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" disabled={saving}>
          {t('stock.returnToCompany')}
        </Button>
      </FormActions>
    </form>
  );
}

export function ReturnToCompanyDialog({ open, onOpenChange, product, batch }: AdjustProps) {
  const { t } = useTranslation();
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('stock.returnToCompany')}
      description={product.name}
    >
      {open && batch && <ReturnForm product={product} batch={batch} onOpenChange={onOpenChange} />}
    </FormDialog>
  );
}
