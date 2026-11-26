import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import { useApp } from '@/app/appContext';
import { useSettings } from '@/app/settingsContext';
import { useSave } from '@/app/useSave';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Button } from '@/components/ui/button';
import { FormActions, FormDialog } from '@/components/ui/dialog';
import { CheckField, TextField } from '@/components/ui/field';
import {
  createCustomer,
  findCustomersByPhone,
  setCustomerActive,
  updateCustomer,
} from '@/db/repos/customersRepo';
import type { CustomerRow } from '@/db/schema';
import { withDigits } from '@/domain/digits';
import { paisaToInput } from '@/domain/money';
import { validate } from '@/lib/form';
import { optionalMoney, optionalPhone, optionalText, requiredText } from '@/lib/validators';

const schema = z.object({
  name: requiredText,
  phone: optionalPhone,
  village: optionalText,
  father_or_ref: optionalText,
  address: optionalText,
  credit_limit: optionalMoney,
  opening_due: optionalMoney,
  note: optionalText,
  is_vip: z.boolean(),
});

type FormValues = z.input<typeof schema>;

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  customer?: CustomerRow;
  /** Tick VIP by default (when adding from the VIP screen). */
  defaultVip?: boolean;
  onSaved?: (id: string) => void;
}

function Form({ customer, defaultVip, onOpenChange, onSaved }: Omit<Props, 'open'>) {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { settings } = useSettings();
  const { save, saving } = useSave();
  const [duplicates, setDuplicates] = useState<string | null>(null);
  const [confirmOff, setConfirmOff] = useState(false);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<FormValues>({
    defaultValues: {
      name: customer?.name ?? '',
      phone: customer?.phone ? withDigits(customer.phone, settings.digits) : '',
      village: customer?.village ?? '',
      father_or_ref: customer?.father_or_ref ?? '',
      address: customer?.address ?? '',
      credit_limit:
        customer?.credit_limit != null ? paisaToInput(customer.credit_limit, settings.digits) : '',
      opening_due: '',
      note: customer?.note ?? '',
      is_vip: customer ? !!customer.is_vip : !!defaultVip,
    },
  });

  const onSubmit = handleSubmit(async (values) => {
    const data = validate(schema, values, setError);
    if (!data) return;
    // The same phone on two customers is allowed, but the owner is told first.
    if (data.phone && duplicates === null) {
      const others = await findCustomersByPhone(ctx.db, data.phone, customer?.id);
      if (others.length > 0) {
        setDuplicates(others.map((c) => c.name).join(', '));
        return;
      }
    }
    const { opening_due, ...input } = data;
    let id = customer?.id ?? '';
    const ok = await save(async () => {
      if (customer) await updateCustomer(ctx, customer.id, input);
      else id = await createCustomer(ctx, input, opening_due ?? 0);
    });
    if (ok) {
      onOpenChange(false);
      onSaved?.(id);
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate>
      <div className="grid grid-cols-2 gap-4">
        <TextField
          label={t('customers.name')}
          required
          autoFocus
          error={errors.name?.message}
          {...register('name')}
        />
        <TextField
          label={t('customers.phone')}
          inputMode="tel"
          error={errors.phone?.message}
          {...register('phone', { onChange: () => setDuplicates(null) })}
        />
        <TextField label={t('customers.village')} {...register('village')} />
        <TextField
          label={t('customers.fatherOrRef')}
          placeholder={t('customers.fatherOrRefHint')}
          {...register('father_or_ref')}
        />
        <TextField className="col-span-2" label={t('customers.address')} {...register('address')} />
        <TextField
          label={t('term.creditLimit')}
          inputMode="decimal"
          hint={t('customers.creditLimitHint')}
          error={errors.credit_limit?.message}
          {...register('credit_limit')}
        />
        {!customer && (
          <TextField
            label={t('customers.openingDue')}
            inputMode="decimal"
            hint={t('customers.openingDueHint')}
            error={errors.opening_due?.message}
            {...register('opening_due')}
          />
        )}
        <TextField className="col-span-2" label={t('common.note')} {...register('note')} />
        <CheckField className="col-span-2" label={t('customers.markVip')} {...register('is_vip')} />
      </div>

      {duplicates && (
        <p
          role="alert"
          className="mt-4 rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-warning"
        >
          {t('customers.duplicatePhone', { names: duplicates })}
        </p>
      )}

      <FormActions>
        {customer && (
          <Button
            variant="ghost"
            className="mr-auto text-danger"
            onClick={() => setConfirmOff(true)}
          >
            {t('common.deactivate')}
          </Button>
        )}
        <Button variant="outline" onClick={() => onOpenChange(false)}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" disabled={saving}>
          {t(duplicates ? 'customers.saveAnyway' : 'common.save')}
        </Button>
      </FormActions>

      {customer && (
        <ConfirmDialog
          open={confirmOff}
          onOpenChange={setConfirmOff}
          title={t('customers.deactivateTitle', { name: customer.name })}
          description={t('customers.deactivateBody')}
          danger
          onConfirm={() => {
            void save(() => setCustomerActive(ctx, customer.id, false)).then(
              (ok) => ok && onOpenChange(false),
            );
          }}
        />
      )}
    </form>
  );
}

export function CustomerFormDialog({ open, onOpenChange, customer, defaultVip, onSaved }: Props) {
  const { t } = useTranslation();
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t(customer ? 'customers.edit' : 'customers.new')}
    >
      {open && (
        <Form
          customer={customer}
          defaultVip={defaultVip}
          onOpenChange={onOpenChange}
          onSaved={onSaved}
        />
      )}
    </FormDialog>
  );
}
