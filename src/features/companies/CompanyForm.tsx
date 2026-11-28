import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import { useApp } from '@/app/appContext';
import { useSave } from '@/app/useSave';
import { Button } from '@/components/ui/button';
import { FormActions, FormDialog } from '@/components/ui/dialog';
import { SelectField, TextField } from '@/components/ui/field';
import { createCompany, updateCompany } from '@/db/repos/companiesRepo';
import type { CompanyKind, CompanyRow } from '@/db/schema';
import { validate } from '@/lib/form';
import { optionalPhone, optionalText, requiredText } from '@/lib/validators';
import { MFS_PROVIDERS } from '@/db/repos/mfsRepo';
import { RECHARGE_OPERATORS } from '@/db/repos/rechargeRepo';

export const COMPANY_KINDS = ['pharma', 'fmcg', 'distributor', 'other'] as const;

const MAIN_KINDS: CompanyKind[] = ['pharma', 'fmcg'];

const schema = z.object({
  name: requiredText,
  name_bn: optionalText,
  kind: z.enum(COMPANY_KINDS),
  mfs_provider: z.string().optional(),
  recharge_operator: z.string().optional(),
  phone: optionalPhone,
  address: optionalText,
  note: optionalText,
});

type FormValues = z.input<typeof schema>;

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Edit this company; leave out to add a new one. */
  company?: CompanyRow;
  /** Kind for a new company: follows the sub-menu it was opened from. */
  defaultKind?: CompanyKind;
  /** A mobile-banking distributor (bKash, Nagad, Rocket): pick the provider instead of a kind. */
  mfs?: boolean;
  /** A recharge (Flexiload) distributor: pick the operator instead of a kind. */
  recharge?: boolean;
  onSaved?: (id: string) => void;
}

function Form({ company, defaultKind, mfs, recharge, onOpenChange, onSaved }: Omit<Props, 'open'>) {
  const isMfs = mfs || !!company?.mfs_provider;
  const isRecharge = !isMfs && (recharge || !!company?.recharge_operator);
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { save, saving } = useSave();
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<FormValues>({
    defaultValues: {
      name: company?.name ?? '',
      name_bn: company?.name_bn ?? '',
      kind: company?.kind ?? defaultKind ?? 'pharma',
      mfs_provider: company?.mfs_provider ?? 'bkash',
      recharge_operator: company?.recharge_operator ?? 'gp',
      phone: company?.phone ?? '',
      address: company?.address ?? '',
      note: company?.note ?? '',
    },
  });

  // The owner chooses between two kinds; an older value is kept selectable when editing.
  const kindChoices: CompanyKind[] =
    company && !MAIN_KINDS.includes(company.kind) ? [...MAIN_KINDS, company.kind] : MAIN_KINDS;

  const onSubmit = handleSubmit(async (values) => {
    const parsed = validate(schema, values, setError);
    if (!parsed) return;
    // Only a distributor carries a provider; an ordinary company never gets one.
    const data = {
      ...parsed,
      mfs_provider: isMfs ? parsed.mfs_provider || 'bkash' : undefined,
      recharge_operator: isRecharge ? parsed.recharge_operator || 'gp' : undefined,
    };
    let id = company?.id ?? '';
    const ok = await save(async () => {
      if (company) await updateCompany(ctx, company.id, data);
      else id = await createCompany(ctx, data);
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
          label={t('companies.name')}
          required
          autoFocus
          error={errors.name?.message}
          {...register('name')}
        />
        <TextField label={t('companies.nameBn')} {...register('name_bn')} />
        {isMfs ? (
          <SelectField label={t('mfs.providerLabel')} {...register('mfs_provider')}>
            {MFS_PROVIDERS.map((p) => (
              <option key={p} value={p}>
                {t(`mfs.provider.${p}`)}
              </option>
            ))}
          </SelectField>
        ) : isRecharge ? (
          <SelectField label={t('recharge.operatorLabel')} {...register('recharge_operator')}>
            {RECHARGE_OPERATORS.map((o) => (
              <option key={o} value={o}>
                {t(`recharge.operator.${o}`)}
              </option>
            ))}
          </SelectField>
        ) : (
          <SelectField label={t('companies.kind')} {...register('kind')}>
            {kindChoices.map((k) => (
              <option key={k} value={k}>
                {t(`companyKind.${k}`)}
              </option>
            ))}
          </SelectField>
        )}
        <TextField
          label={t('companies.phone')}
          inputMode="tel"
          error={errors.phone?.message}
          {...register('phone')}
        />
        <TextField className="col-span-2" label={t('companies.address')} {...register('address')} />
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

export function CompanyFormDialog({
  open,
  onOpenChange,
  company,
  defaultKind,
  mfs,
  recharge,
  onSaved,
}: Props) {
  const { t } = useTranslation();
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t(company ? 'companies.edit' : 'companies.new')}
    >
      {open && (
        <Form
          company={company}
          defaultKind={defaultKind}
          mfs={mfs}
          recharge={recharge}
          onOpenChange={onOpenChange}
          onSaved={onSaved}
        />
      )}
    </FormDialog>
  );
}
