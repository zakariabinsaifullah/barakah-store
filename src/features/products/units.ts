import { useTranslation } from 'react-i18next';

export const BASE_UNITS = ['pcs', 'bottle', 'packet', 'tube', 'ml', 'gm', 'kg', 'litre'] as const;
export const PACK_UNITS = [
  'strip',
  'box',
  'bottle',
  'packet',
  'carton',
  'dozen',
  'kg',
  'litre',
  'sack',
] as const;

export { MEASURED_UNITS } from '@/domain/qty';

/** How many of the small unit make the big one, when that is a fixed fact (1000 gm = 1 kg). */
export function knownUnitsPerPack(base: string, pack: string): number | null {
  if ((base === 'gm' && pack === 'kg') || (base === 'ml' && pack === 'litre')) return 1000;
  if (pack === 'dozen') return 12;
  return null;
}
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
