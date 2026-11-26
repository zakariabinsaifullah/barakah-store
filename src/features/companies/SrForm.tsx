import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import { useApp } from '@/app/appContext';
import { useSave } from '@/app/useSave';
import { Button } from '@/components/ui/button';
import { FormActions, FormDialog } from '@/components/ui/dialog';
import { TextField } from '@/components/ui/field';
import { createSr, parseVisitDays, updateSr } from '@/db/repos/companiesRepo';
import type { SrRow } from '@/db/schema';
import { WEEK_ORDER } from '@/domain/dates';
import { cn } from '@/lib/cn';
import { validate } from '@/lib/form';
import { optionalPhone, optionalText, requiredText } from '@/lib/validators';

const schema = z.object({
  name: requiredText,
  phone: optionalPhone,
  phone2: optionalPhone,
  visit_note: optionalText,
  note: optionalText,
});

type FormValues = z.input<typeof schema>;

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  companyId: string;
  sr?: SrRow;
}

function Form({ companyId, sr, onOpenChange }: Omit<Props, 'open'>) {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { save, saving } = useSave();
  const [days, setDays] = useState<number[]>(sr ? parseVisitDays(sr.visit_days) : []);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<FormValues>({
    defaultValues: {
      name: sr?.name ?? '',
      phone: sr?.phone ?? '',
      phone2: sr?.phone2 ?? '',
      visit_note: sr?.visit_note ?? '',
      note: sr?.note ?? '',
    },
  });

  const toggleDay = (day: number) =>
    setDays((d) => (d.includes(day) ? d.filter((x) => x !== day) : [...d, day]));

  const onSubmit = handleSubmit(async (values) => {
    const data = validate(schema, values, setError);
    if (!data) return;
    const input = { ...data, visit_days: days };
    const ok = await save(() =>
      sr ? updateSr(ctx, sr.id, input) : createSr(ctx, companyId, input),
    );
    if (ok) onOpenChange(false);
  });

  return (
    <form onSubmit={onSubmit} noValidate>
      <div className="grid grid-cols-2 gap-4">
        <TextField
          className="col-span-2"
          label={t('sr.name')}
          required
          autoFocus
          error={errors.name?.message}
          {...register('name')}
        />
        <TextField
          label={t('sr.phone')}
          inputMode="tel"
          error={errors.phone?.message}
          {...register('phone')}
        />
        <TextField
          label={t('sr.phone2')}
          inputMode="tel"
          error={errors.phone2?.message}
          {...register('phone2')}
        />
        <div className="col-span-2">
          <p className="mb-1 text-sm font-medium text-muted">{t('term.visitDays')}</p>
          {/* The week starts on Saturday. */}
          <div className="flex flex-wrap gap-2">
            {WEEK_ORDER.map((day) => {
              const on = days.includes(day);
              return (
                <button
                  key={day}
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggleDay(day)}
                  className={cn(
                    'min-h-10 min-w-14 rounded-lg border px-3 transition-colors',
                    on
                      ? 'border-primary bg-primary font-medium text-primary-fg'
                      : 'border-line-strong bg-surface hover:bg-raised',
                  )}
                >
                  {t(`weekday.${day}`)}
                </button>
              );
            })}
          </div>
        </div>
        <TextField
          className="col-span-2"
          label={t('sr.visitNote')}
          placeholder={t('sr.visitNoteHint')}
          {...register('visit_note')}
        />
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

export function SrFormDialog({ open, onOpenChange, companyId, sr }: Props) {
  const { t } = useTranslation();
  return (
    <FormDialog open={open} onOpenChange={onOpenChange} title={t(sr ? 'sr.edit' : 'sr.new')}>
      {open && <Form companyId={companyId} sr={sr} onOpenChange={onOpenChange} />}
    </FormDialog>
  );
}
