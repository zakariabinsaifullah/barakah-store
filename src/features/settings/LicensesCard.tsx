import { useQuery } from '@tanstack/react-query';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useApp } from '@/app/appContext';
import { useSettings } from '@/app/settingsContext';
import { useSave } from '@/app/useSave';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DateField } from '@/components/ui/date-picker';
import { FormActions, FormDialog } from '@/components/ui/dialog';
import { TextField } from '@/components/ui/field';
import { DateText } from '@/components/values';
import { type LicenseRow, listLicenses, removeLicense, saveLicense } from '@/db/repos/licensesRepo';
import { daysBetween, todayDhaka } from '@/domain/dates';
import { parseIntLoose, withDigits } from '@/domain/digits';
import { DeleteDialog } from '@/components/DeleteDialog';

function Form({ license, onClose }: { license?: LicenseRow; onClose: () => void }) {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { settings } = useSettings();
  const { save, saving } = useSave();
  const [name, setName] = useState(license?.name ?? '');
  const [number, setNumber] = useState(license?.number ?? '');
  const [expiry, setExpiry] = useState(license?.expiry_date ?? '');
  const [remind, setRemind] = useState(
    withDigits(String(license?.remind_days_before ?? 30), settings.digits),
  );
  const days = parseIntLoose(remind);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim() || !expiry || days === null) return;
        void save(() =>
          saveLicense(
            ctx,
            { name, number, expiry_date: expiry, remind_days_before: days, note: null },
            license?.id,
          ),
        ).then((ok) => ok && onClose());
      }}
    >
      <div className="grid grid-cols-2 gap-4">
        <TextField
          label={t('license.name')}
          required
          autoFocus
          placeholder={t('license.nameHint')}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <TextField
          label={t('license.number')}
          value={number}
          onChange={(e) => setNumber(e.target.value)}
        />
        <DateField label={t('term.expiryDate')} required value={expiry} onChange={setExpiry} />
        <TextField
          label={t('license.remind')}
          inputMode="numeric"
          value={remind}
          onChange={(e) => setRemind(e.target.value)}
          error={days === null ? 'errors.badNumber' : undefined}
        />
      </div>
      <FormActions>
        <Button variant="outline" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" disabled={saving || !name.trim() || !expiry || days === null}>
          {t('common.save')}
        </Button>
      </FormActions>
    </form>
  );
}

/** Settings → লাইসেন্স: licences to renew; the dashboard warns before each one expires. */
export function LicensesCard() {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { save } = useSave();
  const today = todayDhaka();
  const [form, setForm] = useState<{ open: boolean; license?: LicenseRow }>({ open: false });
  const [removing, setRemoving] = useState<LicenseRow | null>(null);
  const { data: rows = [] } = useQuery({
    queryKey: ['licenses'],
    queryFn: () => listLicenses(ctx.db),
  });

  return (
    <section className="rounded-xl border border-line bg-surface p-6 shadow-card">
      <div className="flex items-center gap-3">
        <div className="flex-1">
          <h2 className="text-lg font-semibold">{t('term.license')}</h2>
          <p className="text-sm text-muted">{t('license.help')}</p>
        </div>
        <Button variant="outline" onClick={() => setForm({ open: true })}>
          <Plus className="size-5" aria-hidden />
          {t('license.new')}
        </Button>
      </div>
      {rows.length > 0 && (
        <ul className="mt-4 divide-y divide-line rounded-lg border border-line">
          {rows.map((l) => {
            const days = daysBetween(today, l.expiry_date);
            return (
              <li key={l.id} className="flex items-center gap-4 px-4 py-2.5">
                <span className="min-w-0 flex-1">
                  <span className="font-medium">{l.name}</span>
                  {l.number && <span className="ml-2 text-muted">{l.number}</span>}
                </span>
                <DateText date={l.expiry_date} />
                {days < 0 ? (
                  <Badge tone="danger">{t('term.expired')}</Badge>
                ) : (
                  days <= l.remind_days_before && (
                    <Badge tone="warning">{t('license.renewSoon')}</Badge>
                  )
                )}
                <Button
                  variant="ghost"
                  aria-label={t('common.edit')}
                  title={t('common.edit')}
                  onClick={() => setForm({ open: true, license: l })}
                >
                  <Pencil className="size-4" aria-hidden />
                </Button>
                <Button
                  variant="ghost"
                  aria-label={t('common.delete')}
                  title={t('common.delete')}
                  onClick={() => setRemoving(l)}
                >
                  <Trash2 className="size-4 text-danger" aria-hidden />
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      <FormDialog
        open={form.open}
        onOpenChange={(open) => setForm((f) => ({ ...f, open }))}
        title={t(form.license ? 'license.edit' : 'license.new')}
      >
        {form.open && <Form license={form.license} onClose={() => setForm({ open: false })} />}
      </FormDialog>
      <DeleteDialog
        open={!!removing}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={t('license.removeTitle', { name: removing?.name ?? '' })}
        name={removing?.name}
        description={t('license.removeBody')}
        onConfirm={() => {
          if (removing) void save(() => removeLicense(ctx, removing.id), 'common.deleted');
        }}
      />
    </section>
  );
}
