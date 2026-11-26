import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { APP_NAME, APP_NAME_BN } from '@/config/app';
import { parseSaleSettings, type SaleSettings } from '@/config/settings';
import { getAllSettings } from '@/db/repos/settingsRepo';
import { getShop } from '@/db/repos/shopRepo';
import type { ShopProfileRow } from '@/db/schema';
import { useApp } from './appContext';

const DEFAULT_SALE_SETTINGS = parseSaleSettings({});

/** Sale switches (rounding, expired block, memo size, WhatsApp text) of this computer. */
export function useSaleSettings(): SaleSettings {
  const { ctx } = useApp();
  const { data } = useQuery({
    queryKey: ['app-settings'],
    queryFn: async () => parseSaleSettings(await getAllSettings(ctx.db)),
  });
  return data ?? DEFAULT_SALE_SETTINGS;
}

export type ShopInfo = Pick<
  ShopProfileRow,
  'name' | 'phone' | 'address' | 'drug_license_no' | 'memo_footer'
>;

/** Shop details for memos; falls back to the app name until the owner fills them in. */
export function useShop(): ShopInfo {
  const { ctx } = useApp();
  const { i18n } = useTranslation();
  const { data } = useQuery({ queryKey: ['shop'], queryFn: () => getShop(ctx.db) });
  return (
    data ?? {
      name: i18n.language === 'bn' ? APP_NAME_BN : APP_NAME,
      phone: null,
      address: null,
      drug_license_no: null,
      memo_footer: null,
    }
  );
}
