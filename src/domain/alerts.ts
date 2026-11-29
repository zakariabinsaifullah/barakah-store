/** "আজকের সতর্কতা": turns today's facts about the shop into a list of alerts. Pure logic. */
import { daysBetween, type Ymd } from './dates';

export type AlertKind =
  | 'expired'
  | 'expiry7'
  | 'expiry30'
  | 'stockNegative'
  | 'stockOut'
  | 'stockLow'
  | 'promiseToday'
  | 'promiseMissed'
  | 'overLimit'
  | 'mfsLow'
  | 'rechargeLow'
  | 'srVisit'
  | 'license'
  | 'clock'
  | 'sync'
  | 'backup';

export type Severity = 'danger' | 'warning' | 'info';

export interface Alert {
  /** Stable id, used to hide an alert for today. */
  key: string;
  kind: AlertKind;
  severity: Severity;
  /** Product, customer, SR or company name. */
  name: string;
  /** Second line: strength, batch, company, village… */
  sub?: string | null;
  expiry?: Ymd | null;
  /** Stock in base units, with what is needed to show it as packs. */
  qty?: number;
  unitsPerPack?: number;
  baseUnit?: string;
  packUnit?: string | null;
  /** Paisa. */
  amount?: number | null;
  phone?: string | null;
  /** Where clicking the alert goes. */
  route: string;
}

export const ALERT_ORDER: AlertKind[] = [
  'clock',
  'expired',
  'stockNegative',
  'expiry7',
  'stockOut',
  'promiseToday',
  'promiseMissed',
  'overLimit',
  'mfsLow',
  'rechargeLow',
  'stockLow',
  'srVisit',
  'license',
  'expiry30',
  'sync',
  'backup',
];

export const ALERT_SEVERITY: Record<AlertKind, Severity> = {
  expired: 'danger',
  expiry7: 'warning',
  expiry30: 'info',
  stockNegative: 'danger',
  stockOut: 'danger',
  stockLow: 'warning',
  promiseToday: 'warning',
  promiseMissed: 'danger',
  overLimit: 'warning',
  mfsLow: 'warning',
  rechargeLow: 'warning',
  srVisit: 'info',
  license: 'warning',
  clock: 'danger',
  sync: 'warning',
  backup: 'warning',
};

/** Where "see all" of a group goes. */
export const ALERT_LIST_ROUTE: Record<AlertKind, string> = {
  expired: '/medicine?filter=expired',
  expiry7: '/medicine?filter=expiring',
  expiry30: '/medicine?filter=expiring',
  stockNegative: '/medicine?filter=out',
  stockOut: '/medicine?filter=out',
  stockLow: '/medicine?filter=low',
  promiseToday: '/customers/dues',
  promiseMissed: '/customers/dues',
  overLimit: '/customers/dues',
  mfsLow: '/mfs/wallets',
  rechargeLow: '/recharge/balance',
  srVisit: '/companies/medicine',
  license: '/settings?tab=alerts',
  clock: '/settings?tab=backup',
  sync: '/settings?tab=backup',
  backup: '/settings?tab=backup',
};

export interface ProductUnits {
  product_id: string;
  kind: 'medicine' | 'variety';
  name: string;
  strength: string | null;
  units_per_pack: number;
  base_unit: string;
  pack_unit: string | null;
}

export interface ExpiringBatch extends ProductUnits {
  batch_id: string;
  batch_no: string | null;
  expiry_date: Ymd;
  qty: number;
}

export interface StockLevel extends ProductUnits {
  /** Stock that can still be sold: batches whose expiry has passed are left out. */
  qty: number;
  reorder_level: number;
  /**
   * Sum of the batches that are below zero (0 or less). Stock goes below zero when more was
   * sold than the app knew about, for example two computers selling the last strip offline.
   */
  negative_qty?: number;
}

export interface PromiseFact {
  promise_id: string;
  customer_id: string;
  name: string;
  phone: string | null;
  village: string | null;
  promised_date: Ymd;
  status: 'pending' | 'missed';
  /** Promised amount; null = the whole due. */
  amount: number | null;
  balance: number;
}

export interface LimitFact {
  customer_id: string;
  name: string;
  phone: string | null;
  balance: number;
  credit_limit: number;
}

export interface SrFact {
  sr_id: string;
  company_id: string;
  name: string;
  phone: string | null;
  company_name: string;
  /** Weekday numbers, 0 = Sunday … 6 = Saturday. */
  visit_days: number[];
}

export interface LicenseFact {
  id: string;
  name: string;
  number: string | null;
  expiry_date: Ymd;
  remind_days_before: number;
}

/** The names people use for the providers; brand names are written the same in both languages. */
const MFS_BRAND: Record<string, string> = {
  bkash: 'bKash',
  nagad: 'Nagad',
  rocket: 'Rocket',
  upay: 'Upay',
  surecash: 'SureCash',
  mcash: 'mCash',
  mycash: 'MyCash',
  okwallet: 'OK Wallet',
  tap: 'Tap',
  telecash: 'TeleCash',
  islamicwallet: 'Islamic Wallet',
  meghnapay: 'Meghna Pay',
  cellfin: 'CellFin',
};

export interface MfsLowFact {
  account_id: string;
  provider: string;
  label: string | null;
  balance: number;
}

const OPERATOR_BRAND: Record<string, string> = {
  gp: 'Grameenphone',
  robi: 'Robi',
  airtel: 'Airtel',
  banglalink: 'Banglalink',
  teletalk: 'Teletalk',
};

export interface RechargeLowFact {
  account_id: string;
  operator: string;
  label: string | null;
  balance: number;
}

export interface AlertFacts {
  batches: ExpiringBatch[];
  stock: StockLevel[];
  promises: PromiseFact[];
  overLimit: LimitFact[];
  srs: SrFact[];
  licenses: LicenseFact[];
  backupStale: boolean;
  /** Mobile-banking wallets below their warning level. */
  mfsLow?: MfsLowFact[];
  /** Recharge (Flexiload) accounts below their warning level. */
  rechargeLow?: RechargeLowFact[];
  /** The PC clock is more than 5 minutes away from the server's. */
  clockWrong?: boolean;
  /** Cloud sync is on but has not succeeded for 24 hours. */
  syncStale?: boolean;
}

/** Days ahead that count as urgent (amber) and as "coming up" (info). */
export const EXPIRY_URGENT_DAYS = 7;
export const EXPIRY_SOON_DAYS = 30;

export function buildAlerts(
  facts: AlertFacts,
  today: Ymd,
  /** 0 = Sunday … 6 = Saturday. */
  weekday: number,
  opts: { urgentDays?: number } = {},
): Alert[] {
  const urgent = opts.urgentDays ?? EXPIRY_URGENT_DAYS;
  const alerts: Alert[] = [];
  const add = (kind: AlertKind, alert: Omit<Alert, 'kind' | 'severity'>) =>
    alerts.push({ kind, severity: ALERT_SEVERITY[kind], ...alert });
  const units = (p: ProductUnits) => ({
    unitsPerPack: p.units_per_pack,
    baseUnit: p.base_unit,
    packUnit: p.pack_unit,
    route: `/${p.kind}/${p.product_id}`,
  });

  for (const b of facts.batches) {
    if (b.qty <= 0) continue;
    const days = daysBetween(today, b.expiry_date);
    const kind =
      days < 0
        ? 'expired'
        : days <= urgent
          ? 'expiry7'
          : days <= EXPIRY_SOON_DAYS
            ? 'expiry30'
            : null;
    if (!kind) continue;
    add(kind, {
      key: `${kind}:${b.batch_id}`,
      name: b.name,
      sub: [b.strength, b.batch_no].filter(Boolean).join(' · ') || null,
      expiry: b.expiry_date,
      qty: b.qty,
      ...units(b),
    });
  }

  for (const s of facts.stock) {
    if ((s.negative_qty ?? 0) < 0) {
      // The shelf and the book disagree: this needs a recount, not just a re-order.
      add('stockNegative', {
        key: `stockNegative:${s.product_id}`,
        name: s.name,
        sub: s.strength,
        qty: s.negative_qty,
        ...units(s),
      });
    }
    if (s.reorder_level <= 0 || s.qty > s.reorder_level) continue;
    const kind = s.qty <= 0 ? 'stockOut' : 'stockLow';
    add(kind, {
      key: `${kind}:${s.product_id}`,
      name: s.name,
      sub: s.strength,
      qty: s.qty,
      ...units(s),
    });
  }

  // One line per customer: a promise due today, or the latest one they missed.
  const seen = new Set<string>();
  const ordered = [...facts.promises].sort((a, b) => (a.promised_date < b.promised_date ? 1 : -1));
  for (const p of ordered) {
    if (p.balance <= 0 || seen.has(p.customer_id)) continue;
    const dueToday = p.status === 'pending' && p.promised_date === today;
    const missed = p.status === 'missed' || (p.status === 'pending' && p.promised_date < today);
    if (!dueToday && !missed) continue;
    seen.add(p.customer_id);
    add(dueToday ? 'promiseToday' : 'promiseMissed', {
      key: dueToday ? `promise:${p.promise_id}:${today}` : `missed:${p.promise_id}`,
      name: p.name,
      sub: p.village,
      expiry: dueToday ? null : p.promised_date,
      amount: Math.min(p.amount ?? p.balance, p.balance),
      phone: p.phone,
      route: `/customers/${p.customer_id}`,
    });
  }

  for (const c of facts.overLimit) {
    if (c.balance <= c.credit_limit) continue;
    add('overLimit', {
      key: `limit:${c.customer_id}`,
      name: c.name,
      amount: c.balance,
      phone: c.phone,
      route: `/customers/${c.customer_id}`,
    });
  }

  for (const w of facts.mfsLow ?? []) {
    add('mfsLow', {
      key: `mfs:${w.account_id}`,
      name: w.label || MFS_BRAND[w.provider] || w.provider,
      amount: w.balance,
      route: '/mfs/wallets',
    });
  }

  for (const a of facts.rechargeLow ?? []) {
    add('rechargeLow', {
      key: `recharge:${a.account_id}`,
      name: a.label || OPERATOR_BRAND[a.operator] || a.operator,
      amount: a.balance,
      route: '/recharge/balance',
    });
  }

  for (const sr of facts.srs) {
    if (!sr.visit_days.includes(weekday)) continue;
    add('srVisit', {
      key: `sr:${sr.sr_id}:${today}`,
      name: sr.company_name,
      sub: sr.name,
      phone: sr.phone,
      route: `/companies/${sr.company_id}?tab=order`,
    });
  }

  for (const l of facts.licenses) {
    const days = daysBetween(today, l.expiry_date);
    if (days > l.remind_days_before) continue;
    add('license', {
      key: `license:${l.id}:${l.expiry_date}`,
      name: l.name,
      sub: l.number,
      expiry: l.expiry_date,
      route: '/settings?tab=alerts',
    });
    // An expired licence is urgent, not just a reminder.
    if (days < 0) (alerts[alerts.length - 1] as Alert).severity = 'danger';
  }

  if (facts.clockWrong) add('clock', { key: 'clock', name: '', route: '/settings?tab=backup' });
  if (facts.syncStale) add('sync', { key: 'sync', name: '', route: '/settings?tab=backup' });
  if (facts.backupStale) add('backup', { key: 'backup', name: '', route: '/settings?tab=backup' });
  return alerts;
}

/** Alerts by kind, in display order, without the ones hidden for today. */
export function groupAlerts(alerts: Alert[], dismissed: ReadonlySet<string> = new Set()) {
  const visible = alerts.filter((a) => !dismissed.has(a.key));
  return ALERT_ORDER.map((kind) => ({
    kind,
    items: visible.filter((a) => a.kind === kind),
  })).filter((g) => g.items.length > 0);
}
