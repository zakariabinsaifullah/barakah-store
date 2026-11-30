import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import { useApp } from '@/app/appContext';
import { useSettings } from '@/app/settingsContext';
import { useSave } from '@/app/useSave';
import { Button } from '@/components/ui/button';
import { FormActions, FormDialog } from '@/components/ui/dialog';
import { CheckField, SelectField, TextField } from '@/components/ui/field';
import { listCompanies } from '@/db/repos/companiesRepo';
import { createProduct, listCategories, updateProduct } from '@/db/repos/productsRepo';
import type { ProductKind, ProductRow } from '@/db/schema';
import { withDigits } from '@/domain/digits';
import { paisaToInput } from '@/domain/money';
import { validate } from '@/lib/form';
import { money, optionalMoney, optionalText, requiredText, wholeNumber } from '@/lib/validators';
import {
  BASE_UNITS,
  DOSAGE_FORMS,
  knownUnitsPerPack,
  MEASURED_UNITS,
  PACK_UNITS,
  useUnitLabel,
} from './units';

const schema = z.object({
  name: requiredText,
  name_bn: optionalText,
  company_id: optionalText,
  generic_name: optionalText,
  strength: optionalText,
  dosage_form: optionalText,
  indication: optionalText,
  category: optionalText,
  base_unit: requiredText,
  pack_unit: optionalText,
  units_per_pack: wholeNumber({ min: 1, empty: 1 }),
  mrp_per_pack: money,
  purchase_price_per_pack: optionalMoney,
  loose_price: optionalMoney,
  reorder_level: wholeNumber({ empty: 0 }),
  track_expiry: z.boolean(),
  allow_loose_sale: z.boolean(),
  rx_required: z.boolean(),
  rack: optionalText,
  barcode: optionalText,
  note: optionalText,
});

type FormValues = z.input<typeof schema>;

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  kind: ProductKind;
  product?: ProductRow;
  onSaved?: (id: string) => void;
}

function Form({ kind, product, onOpenChange, onSaved }: Omit<Props, 'open'>) {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { settings } = useSettings();
  const { save, saving } = useSave();
  const unitLabel = useUnitLabel();
  const medicine = kind === 'medicine';
  const num = (n: number) => withDigits(String(n), settings.digits);
  const taka = (p: number | null | undefined) =>
    p == null ? '' : paisaToInput(p, settings.digits);

  const { data: companies = [] } = useQuery({
    queryKey: ['companies', '', false],
    queryFn: () => listCompanies(ctx.db),
  });
  const { data: categories = [] } = useQuery({
    queryKey: ['product-categories'],
    queryFn: () => listCategories(ctx.db),
    enabled: !medicine,
  });

  const {
    register,
    handleSubmit,
    setError,
    setValue,
    watch,
    formState: { errors },
  } = useForm<FormValues>({
    // Medicine starts as strips of 10 tablets with expiry tracking on.
    defaultValues: {
      name: product?.name ?? '',
      name_bn: product?.name_bn ?? '',
      company_id: product?.company_id ?? '',
      generic_name: product?.generic_name ?? '',
      strength: product?.strength ?? '',
      dosage_form: product?.dosage_form ?? (medicine ? 'tablet' : ''),
      indication: product?.indication ?? '',
      category: product?.category ?? '',
      base_unit: product?.base_unit ?? 'pcs',
      pack_unit: product ? (product.pack_unit ?? '') : medicine ? 'strip' : '',
      units_per_pack: num(product?.units_per_pack ?? (medicine ? 10 : 1)),
      mrp_per_pack: taka(product?.mrp_per_pack),
      purchase_price_per_pack: taka(product?.purchase_price_per_pack),
      loose_price: taka(product?.loose_price),
      reorder_level: product?.reorder_level ? num(product.reorder_level) : '',
      track_expiry: product ? !!product.track_expiry : medicine,
      allow_loose_sale: product ? !!product.allow_loose_sale : true,
      rx_required: product ? !!product.rx_required : false,
      rack: product?.rack ?? '',
      barcode: product?.barcode ?? '',
      note: product?.note ?? '',
    },
  });
  const hasPack = !!watch('pack_unit');
  // Sold by weight or volume (gm, ml): there is no "price of one gram" to ask for.
  const measured = MEASURED_UNITS.includes(watch('base_unit'));
  // 1000 gm to the kg, 12 to the dozen: filled in when the units say so.
  const baseUnit = watch('base_unit');
  const packUnit = watch('pack_unit');
  useEffect(() => {
    const known = knownUnitsPerPack(baseUnit, packUnit ?? '');
    if (known) setValue('units_per_pack', num(known));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseUnit, packUnit]);
  const baseLabel = unitLabel(watch('base_unit'));
  const priceUnit = hasPack ? unitLabel(watch('pack_unit')) : baseLabel;

  const onSubmit = handleSubmit(async (values) => {
    const data = validate(schema, values, setError);
    if (!data) return;
    const input = { ...data, kind };
    let id = product?.id ?? '';
    const ok = await save(async () => {
      if (product) await updateProduct(ctx, product.id, input);
      else id = await createProduct(ctx, input);
    });
    if (ok) {
      onOpenChange(false);
      onSaved?.(id);
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate>
      <div className="grid grid-cols-3 gap-4">
        <TextField
          className="col-span-2"
          label={t('products.name')}
          required
          autoFocus
          error={errors.name?.message}
          {...register('name')}
        />
        <TextField label={t('products.nameBn')} {...register('name_bn')} />

        {medicine ? (
          <>
            <TextField label={t('term.genericName')} {...register('generic_name')} />
            <TextField
              label={t('term.strength')}
              placeholder={t('products.strengthHint')}
              {...register('strength')}
            />
            <SelectField label={t('term.dosageForm')} {...register('dosage_form')}>
              {DOSAGE_FORMS.map((f) => (
                <option key={f} value={f}>
                  {t(`forms.${f}`)}
                </option>
              ))}
            </SelectField>
            <TextField
              className="col-span-3"
              label={t('products.useFor')}
              placeholder={t('products.useForHint')}
              {...register('indication')}
            />
          </>
        ) : (
          <>
            <TextField
              label={t('products.category')}
              list="product-categories"
              {...register('category')}
            />
            <datalist id="product-categories">
              {categories.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </>
        )}

        <SelectField
          className={medicine ? 'col-span-3' : 'col-span-2'}
          label={t('term.company')}
          {...register('company_id')}
        >
          <option value="">{t('products.noCompany')}</option>
          {companies.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </SelectField>

        <SelectField
          label={t('products.baseUnit')}
          hint={t('products.baseUnitHint')}
          {...register('base_unit')}
        >
          {BASE_UNITS.map((u) => (
            <option key={u} value={u}>
              {unitLabel(u)}
            </option>
          ))}
        </SelectField>
        <SelectField
          label={t('products.packUnit')}
          hint={measured ? t('products.measuredHint') : undefined}
          {...register('pack_unit')}
        >
          <option value="">{t('products.noPack')}</option>
          {PACK_UNITS.map((u) => (
            <option key={u} value={u}>
              {unitLabel(u)}
            </option>
          ))}
        </SelectField>
        <TextField
          label={t('products.unitsPerPack', { pack: priceUnit, unit: baseLabel })}
          inputMode="numeric"
          disabled={!hasPack}
          error={errors.units_per_pack?.message}
          {...register('units_per_pack')}
        />

        <TextField
          label={t('products.mrpPer', { unit: priceUnit })}
          required
          inputMode="decimal"
          error={errors.mrp_per_pack?.message}
          {...register('mrp_per_pack')}
        />
        <TextField
          label={t('products.costPer', { unit: priceUnit })}
          inputMode="decimal"
          error={errors.purchase_price_per_pack?.message}
          {...register('purchase_price_per_pack')}
        />
        {/* A packet can have its own price for a single piece (12 for ৳100, one for ৳10). */}
        {hasPack && !measured && watch('allow_loose_sale') && (
          <TextField
            label={t('products.loosePricePer', { unit: baseLabel })}
            inputMode="decimal"
            hint={t('products.loosePriceHint', { pack: priceUnit })}
            error={errors.loose_price?.message}
            {...register('loose_price')}
          />
        )}
        <TextField
          label={t('products.reorderLevel', { unit: baseLabel })}
          inputMode="numeric"
          hint={t('products.reorderHint')}
          error={errors.reorder_level?.message}
          {...register('reorder_level')}
        />

        <TextField
          label={t('term.rack')}
          placeholder={t('products.rackHint')}
          {...register('rack')}
        />
        {/* A scanner types the code and then presses Enter: here that must not save the form. */}
        <TextField
          label={t('products.barcode')}
          hint={t('products.barcodeHint')}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.preventDefault();
          }}
          {...register('barcode')}
        />
        <TextField label={t('common.note')} {...register('note')} />

        <CheckField label={t('products.trackExpiry')} {...register('track_expiry')} />
        {hasPack && (
          <CheckField
            label={t('products.allowLoose', { unit: baseLabel })}
            {...register('allow_loose_sale')}
          />
        )}
        {medicine && <CheckField label={t('term.rxRequired')} {...register('rx_required')} />}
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

export function ProductFormDialog({ open, onOpenChange, kind, product, onSaved }: Props) {
  const { t } = useTranslation();
  const title = product
    ? 'products.edit'
    : kind === 'medicine'
      ? 'products.newMedicine'
      : 'products.newVariety';
  return (
    <FormDialog open={open} onOpenChange={onOpenChange} title={t(title)} wide>
      {open && <Form kind={kind} product={product} onOpenChange={onOpenChange} onSaved={onSaved} />}
    </FormDialog>
  );
}
