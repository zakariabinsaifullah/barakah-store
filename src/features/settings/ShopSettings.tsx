import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useApp } from '@/app/appContext';
import { useSave } from '@/app/useSave';
import { useSaleSettings } from '@/app/useShopData';
import { Button } from '@/components/ui/button';
import { CheckField, SelectField, TextField } from '@/components/ui/field';
import { APP_NAME_BN } from '@/config/app';
import {
  DEFAULT_WHATSAPP_TEMPLATE,
  type SaleSettings,
  saleSettingsToRows,
} from '@/config/settings';
import { setSettings } from '@/db/repos/settingsRepo';
import { getShop, saveShop, type ShopInput } from '@/db/repos/shopRepo';

const cardClass = 'rounded-xl border border-line bg-surface p-6 shadow-card';

const EMPTY_SHOP: ShopInput = {
  name: APP_NAME_BN,
  owner_name: null,
  phone: null,
  address: null,
  drug_license_no: null,
  trade_license_no: null,
  memo_footer: null,
};

/** Shop details printed on every memo. */
export function ShopCard() {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { save, saving } = useSave();
  const { data: stored } = useQuery({ queryKey: ['shop'], queryFn: () => getShop(ctx.db) });
  const [form, setForm] = useState<ShopInput>(EMPTY_SHOP);
  useEffect(() => {
    if (stored) setForm(stored);
  }, [stored]);

  const field = (key: keyof ShopInput) => ({
    value: form[key] ?? '',
    onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
      setForm((f) => ({ ...f, [key]: e.target.value })),
  });

  return (
    <section className={cardClass}>
      <h2 className="text-lg font-semibold">{t('shop.title')}</h2>
      <p className="text-sm text-muted">{t('shop.help')}</p>
      <form
        className="mt-4 grid grid-cols-3 gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void save(() => saveShop(ctx, form));
        }}
      >
        <TextField label={t('shop.name')} required {...field('name')} />
        <TextField label={t('shop.owner')} {...field('owner_name')} />
        <TextField label={t('shop.phone')} inputMode="tel" {...field('phone')} />
        <TextField className="col-span-3" label={t('shop.address')} {...field('address')} />
        <TextField label={t('shop.drugLicense')} {...field('drug_license_no')} />
        <TextField label={t('shop.tradeLicense')} {...field('trade_license_no')} />
        <TextField
          label={t('shop.memoFooter')}
          placeholder={t('shop.memoFooterHint')}
          {...field('memo_footer')}
        />
        <div className="col-span-3 flex justify-end">
          <Button type="submit" disabled={saving || !form.name.trim()}>
            {t('common.save')}
          </Button>
        </div>
      </form>
    </section>
  );
}

/** Sale switches of this computer: rounding, expired block, memo paper, reminder text. */
export function SaleSettingsCard() {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const queryClient = useQueryClient();
  const current = useSaleSettings();
  const [template, setTemplate] = useState(current.whatsappTemplate);
  useEffect(() => setTemplate(current.whatsappTemplate), [current.whatsappTemplate]);

  const change = (patch: Partial<SaleSettings>) => {
    setSettings(ctx.db, saleSettingsToRows({ ...current, ...patch }))
      .then(() => queryClient.invalidateQueries({ queryKey: ['app-settings'] }))
      .then(() => toast.success(t('common.saved')))
      .catch(() => toast.error(t('common.saveFailed')));
  };

  return (
    <section className={cardClass}>
      <h2 className="text-lg font-semibold">{t('saleSettings.title')}</h2>
      <div className="mt-4 grid grid-cols-3 gap-4">
        <CheckField
          label={t('saleSettings.round')}
          checked={current.roundToTaka}
          onChange={(e) => change({ roundToTaka: e.target.checked })}
        />
        <CheckField
          label={t('saleSettings.blockExpired')}
          checked={current.blockExpired}
          onChange={(e) => change({ blockExpired: e.target.checked })}
        />
        <SelectField
          label={t('saleSettings.memoSize')}
          value={current.memoSize}
          onChange={(e) => change({ memoSize: e.target.value as SaleSettings['memoSize'] })}
        >
          <option value="80mm">{t('saleSettings.memo80')}</option>
          <option value="a5">{t('saleSettings.memoA5')}</option>
        </SelectField>
        <div className="col-span-3">
          <label htmlFor="wa-template" className="mb-1 block text-sm font-medium text-muted">
            {t('saleSettings.whatsapp')}
          </label>
          <textarea
            id="wa-template"
            rows={3}
            value={template}
            onChange={(e) => setTemplate(e.target.value)}
            className="w-full rounded-lg border border-line-strong bg-surface px-3 py-2"
          />
          <p className="mt-1 text-sm text-subtle">{t('saleSettings.whatsappHint')}</p>
        </div>
        <div className="col-span-3 flex justify-end gap-3">
          <Button variant="outline" onClick={() => setTemplate(DEFAULT_WHATSAPP_TEMPLATE)}>
            {t('settings.reset')}
          </Button>
          <Button
            disabled={template.trim() === current.whatsappTemplate}
            onClick={() => change({ whatsappTemplate: template })}
          >
            {t('common.save')}
          </Button>
        </div>
      </div>
    </section>
  );
}
