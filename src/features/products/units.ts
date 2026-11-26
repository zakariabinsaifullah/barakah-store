import { useTranslation } from 'react-i18next';

export const BASE_UNITS = ['pcs', 'bottle', 'packet', 'tube', 'ml', 'gm'] as const;
export const PACK_UNITS = ['strip', 'box', 'bottle', 'packet', 'carton'] as const;
export const DOSAGE_FORMS = [
  'tablet',
  'capsule',
  'syrup',
  'suspension',
  'injection',
  'drop',
  'cream',
  'ointment',
  'inhaler',
  'powder',
  'other',
] as const;

/** Translates a stored unit code ("pcs", "strip"); unknown codes are shown as they are. */
export function useUnitLabel() {
  const { t } = useTranslation();
  return (unit: string | null | undefined) =>
    unit ? t(`units.${unit}`, { defaultValue: unit }) : '';
}
