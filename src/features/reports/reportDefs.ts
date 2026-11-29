/**
 * The reports. Each one says how to load its rows and how to show each column as text,
 * so the same definition feeds the screen, the print-out and the CSV file.
 */
import type { TFunction } from 'i18next';
import type { Db } from '@/db/client';
import {
  cashBookReport,
  duesReport,
  expiryReport,
  movementsReport,
  payableReport,
  profitLoss,
  purchasesReport,
  type Range,
  salesReport,
  slowProducts,
  stockReport,
  topProducts,
  type Units,
} from '@/db/repos/reportsRepo';
import { mfsRegister, mfsReport } from '@/db/repos/mfsRepo';
import { listCompanyReturns } from '@/db/repos/purchasesRepo';
import { rechargeRegister, rechargeReport } from '@/db/repos/rechargeRepo';
import { dhakaDateOf, type Ymd } from '@/domain/dates';

export interface Fmt {
  t: TFunction;
  money: (paisa: number) => string;
  qty: (qty: number, units: Units) => string;
  date: (ymd: Ymd) => string;
  num: (n: number) => string;
  text: (s: string) => string;
}

export interface Col<R> {
  /** i18n key of the heading. */
  header: string;
  align?: 'right';
  cell: (row: R, f: Fmt) => string;
  /** Shown in the totals line. */
  total?: (rows: R[], f: Fmt) => string;
}

export interface ReportDef<R = never> {
  id: string;
  title: string;
  /** Uses the from–to dates (otherwise it shows the situation right now). */
  range: boolean;
  modes?: [value: string, label: string][];
  load: (db: Db, range: Range, today: Ymd, mode: string) => Promise<R[]>;
  columns: Col<R>[];
}

const sum =
  <R>(pick: (r: R) => number) =>
  (rows: R[], f: Fmt) =>
    f.money(rows.reduce((s, r) => s + pick(r), 0));
const name = (r: { name: string; strength: string | null }) =>
  r.strength ? `${r.name} ${r.strength}` : r.name;
const def = <R>(d: ReportDef<R>) => d as unknown as ReportDef;

function agingBucket(days: number): string {
  return days <= 30
    ? 'reports.age0'
    : days <= 60
      ? 'reports.age31'
      : days <= 90
        ? 'reports.age61'
        : 'reports.age90';
}
function expiryBucket(days: number): string {
  return days < 0
    ? 'term.expired'
    : days <= 7
      ? 'reports.exp7'
      : days <= 30
        ? 'reports.exp30'
        : 'reports.exp90';
}

export const REPORTS: ReportDef[] = [
  def({
    id: 'sales',
    title: 'reports.sales',
    range: true,
    modes: [
      ['day', 'reports.byDay'],
      ['month', 'reports.byMonth'],
      ['device', 'reports.byDevice'],
    ],
    load: (db, range, _today, mode) => salesReport(db, range, mode as 'day' | 'month' | 'device'),
    columns: [
      {
        header: 'reports.period',
        cell: (r, f) => (/^\d{4}-\d{2}-\d{2}$/.test(r.label) ? f.date(r.label) : f.text(r.label)),
        total: (_r, f) => f.t('term.total'),
      },
      {
        header: 'reports.count',
        align: 'right',
        cell: (r, f) => f.num(r.count),
        total: (rows, f) => f.num(rows.reduce((s, r) => s + r.count, 0)),
      },
      {
        header: 'term.total',
        align: 'right',
        cell: (r, f) => f.money(r.total),
        total: sum((r) => r.total),
      },
      {
        header: 'payMethod.cash',
        align: 'right',
        cell: (r, f) => f.money(r.cash),
        total: sum((r) => r.cash),
      },
      {
        header: 'payMethod.bkash',
        align: 'right',
        cell: (r, f) => f.money(r.bkash),
        total: sum((r) => r.bkash),
      },
      {
        header: 'payMethod.nagad',
        align: 'right',
        cell: (r, f) => f.money(r.nagad),
        total: sum((r) => r.nagad),
      },
      {
        header: 'payMethod.rocket',
        align: 'right',
        cell: (r, f) => f.money(r.rocket),
        total: sum((r) => r.rocket),
      },
      {
        header: 'payMethod.other',
        align: 'right',
        cell: (r, f) => f.money(r.other),
        total: sum((r) => r.other),
      },
      {
        header: 'term.due',
        align: 'right',
        cell: (r, f) => f.money(r.due),
        total: sum((r) => r.due),
      },
    ],
  }),
  def({
    id: 'profit',
    title: 'reports.profit',
    range: true,
    load: async (db, range) => {
      const p = await profitLoss(db, range);
      return [
        { label: 'reports.plSales', amount: p.sales },
        { label: 'reports.plReturns', amount: -p.returns },
        { label: 'reports.plCost', amount: -p.cost },
        { label: 'reports.plGross', amount: p.grossProfit },
        { label: 'reports.plIncome', amount: p.otherIncome },
        ...p.expenses.map((e) => ({ label: '', raw: `${e.category}`, amount: -e.amount })),
        { label: 'reports.plNet', amount: p.netProfit },
      ] as { label: string; raw?: string; amount: number }[];
    },
    columns: [
      {
        header: 'ledger.what',
        cell: (r, f) => (r.raw ? `${f.t('term.expense')}: ${r.raw}` : f.t(r.label)),
      },
      { header: 'ledger.amount', align: 'right', cell: (r, f) => f.money(r.amount) },
    ],
  }),
  def({
    id: 'purchases',
    title: 'reports.purchases',
    range: true,
    modes: [
      ['day', 'reports.byDay'],
      ['month', 'reports.byMonth'],
      ['company', 'reports.byCompany'],
    ],
    load: (db, range, _today, mode) =>
      purchasesReport(db, range, mode as 'day' | 'month' | 'company'),
    columns: [
      {
        header: 'reports.period',
        cell: (r, f) => (/^\d{4}-\d{2}-\d{2}$/.test(r.label) ? f.date(r.label) : f.text(r.label)),
        total: (_r, f) => f.t('term.total'),
      },
      {
        header: 'reports.count',
        align: 'right',
        cell: (r, f) => f.num(r.count),
        total: (rows, f) => f.num(rows.reduce((s, r) => s + r.count, 0)),
      },
      {
        header: 'purchases.totalBought',
        align: 'right',
        cell: (r, f) => f.money(r.total),
        total: sum((r) => r.total),
      },
      {
        header: 'term.paid',
        align: 'right',
        cell: (r, f) => f.money(r.paid),
        total: sum((r) => r.paid),
      },
      {
        header: 'term.due',
        align: 'right',
        cell: (r, f) => f.money(r.due),
        total: sum((r) => r.due),
      },
    ],
  }),
  def({
    id: 'returns',
    title: 'reports.returns',
    range: true,
    load: (db, range) => listCompanyReturns(db, range),
    columns: [
      {
        header: 'common.date',
        cell: (r, f) => f.date(dhakaDateOf(r.moved_at)),
        total: (_r, f) => f.t('term.total'),
      },
      { header: 'term.products', cell: (r) => name(r) },
      { header: 'term.batch', cell: (r) => r.batch_no ?? '—' },
      { header: 'term.company', cell: (r) => r.company_name ?? '—' },
      {
        header: 'returns.reason',
        cell: (r, f) => (r.reason ? f.t(`returns.reasons.${r.reason}`) : (r.note ?? '—')),
      },
      { header: 'stock.qty', align: 'right', cell: (r, f) => f.qty(r.qty, r) },
      {
        header: 'returns.value',
        align: 'right',
        cell: (r, f) => f.money(r.value),
        total: sum((r) => r.value),
      },
    ],
  }),
  def({
    id: 'mfs',
    title: 'reports.mfs',
    range: true,
    modes: [
      ['day', 'reports.byDay'],
      ['month', 'reports.byMonth'],
      ['provider', 'reports.byProvider'],
    ],
    load: (db, range, _today, mode) => mfsReport(db, range, mode as 'day' | 'month' | 'provider'),
    columns: [
      {
        header: 'reports.period',
        cell: (r, f) =>
          /^\d{4}-\d{2}-\d{2}$/.test(r.label)
            ? f.date(r.label)
            : /^[a-z]+$/.test(r.label)
              ? f.t(`mfs.provider.${r.label}`)
              : f.text(r.label),
        total: (_r, f) => f.t('term.total'),
      },
      {
        header: 'reports.count',
        align: 'right',
        cell: (r, f) => f.num(r.count),
        total: (rows, f) => f.num(rows.reduce((s, r) => s + r.count, 0)),
      },
      {
        header: 'mfs.txn.cash_in',
        align: 'right',
        cell: (r, f) => f.money(r.cashIn),
        total: sum((r) => r.cashIn),
      },
      {
        header: 'mfs.txn.cash_out',
        align: 'right',
        cell: (r, f) => f.money(r.cashOut),
        total: sum((r) => r.cashOut),
      },
      {
        header: 'mfs.txn.send_money',
        align: 'right',
        cell: (r, f) => f.money(r.sendMoney),
        total: sum((r) => r.sendMoney),
      },
      {
        header: 'mfs.earned',
        align: 'right',
        cell: (r, f) => f.money(r.earned),
        total: sum((r) => r.earned),
      },
      {
        header: 'reports.commissionGot',
        align: 'right',
        cell: (r, f) => f.money(r.commission),
        total: sum((r) => r.commission),
      },
    ],
  }),
  def({
    id: 'mfsRegister',
    title: 'reports.mfsRegister',
    range: true,
    load: (db, range) => mfsRegister(db, range),
    columns: [
      {
        header: 'common.date',
        cell: (r, f) => `${f.date(dhakaDateOf(r.txn_at))} ${f.text(r.txn_at.slice(11, 16))}`,
        total: (_r, f) => f.t('term.total'),
      },
      {
        header: 'mfs.providerLabel',
        cell: (r, f) => (r.provider ? f.t(`mfs.provider.${r.provider}`) : '—'),
      },
      { header: 'mfs.type', cell: (r, f) => f.t(`mfs.txn.${r.txn_type}`) },
      {
        header: 'mfs.customerNumber',
        cell: (r, f) => (r.customer_phone ? f.text(r.customer_phone) : '—'),
      },
      { header: 'term.customer', cell: (r) => r.customer_name ?? '—' },
      { header: 'mfs.trxId', cell: (r) => r.trx_id ?? '—' },
      {
        header: 'term.amount',
        align: 'right',
        cell: (r, f) => f.money(r.amount),
        total: sum((r) => r.amount),
      },
    ],
  }),
  def({
    id: 'recharge',
    title: 'reports.recharge',
    range: true,
    modes: [
      ['day', 'reports.byDay'],
      ['month', 'reports.byMonth'],
      ['operator', 'reports.byOperator'],
    ],
    load: (db, range, _today, mode) =>
      rechargeReport(db, range, mode as 'day' | 'month' | 'operator'),
    columns: [
      {
        header: 'reports.period',
        cell: (r, f) =>
          /^\d{4}-\d{2}-\d{2}$/.test(r.label)
            ? f.date(r.label)
            : /^[a-z]+$/.test(r.label)
              ? f.t(`recharge.operator.${r.label}`)
              : f.text(r.label),
        total: (_r, f) => f.t('term.total'),
      },
      {
        header: 'recharge.count',
        align: 'right',
        cell: (r, f) => f.num(r.count),
        total: (rows, f) => f.num(rows.reduce((s, r) => s + r.count, 0)),
      },
      {
        header: 'recharge.total',
        align: 'right',
        cell: (r, f) => f.money(r.recharged),
        total: sum((r) => r.recharged),
      },
      {
        header: 'mfs.earned',
        align: 'right',
        cell: (r, f) => f.money(r.earned),
        total: sum((r) => r.earned),
      },
      {
        header: 'recharge.loadBought',
        align: 'right',
        cell: (r, f) => f.money(r.loadBought),
        total: sum((r) => r.loadBought),
      },
      {
        header: 'recharge.costLabel',
        align: 'right',
        cell: (r, f) => f.money(r.loadCost),
        total: sum((r) => r.loadCost),
      },
    ],
  }),
  def({
    id: 'rechargeRegister',
    title: 'reports.rechargeRegister',
    range: true,
    load: (db, range) => rechargeRegister(db, range),
    columns: [
      {
        header: 'common.date',
        cell: (r, f) => `${f.date(dhakaDateOf(r.txn_at))} ${f.text(r.txn_at.slice(11, 16))}`,
        total: (_r, f) => f.t('term.total'),
      },
      { header: 'recharge.operatorLabel', cell: (r, f) => f.t(`recharge.operator.${r.operator}`) },
      {
        header: 'recharge.number',
        cell: (r, f) => (r.customer_phone ? f.text(r.customer_phone) : '—'),
      },
      { header: 'term.customer', cell: (r) => r.customer_name ?? '—' },
      {
        header: 'term.amount',
        align: 'right',
        cell: (r, f) => f.money(r.amount),
        total: sum((r) => r.amount),
      },
      {
        header: 'term.due',
        align: 'right',
        cell: (r, f) => f.money(r.due_amount),
        total: sum((r) => r.due_amount),
      },
    ],
  }),
  def({
    id: 'stock',
    title: 'reports.stock',
    range: false,
    load: (db) => stockReport(db),
    columns: [
      {
        header: 'term.company',
        cell: (r) => r.company_name ?? '—',
        total: (_r, f) => f.t('term.total'),
      },
      { header: 'term.products', cell: (r) => name(r) },
      { header: 'term.stock', align: 'right', cell: (r, f) => f.qty(r.qty, r) },
      {
        header: 'reports.costValue',
        align: 'right',
        cell: (r, f) => f.money(r.costValue),
        total: sum((r) => r.costValue),
      },
      {
        header: 'reports.mrpValue',
        align: 'right',
        cell: (r, f) => f.money(r.mrpValue),
        total: sum((r) => r.mrpValue),
      },
    ],
  }),
  def({
    id: 'expiry',
    title: 'reports.expiry',
    range: false,
    load: (db, _range, today) => expiryReport(db, today),
    columns: [
      {
        header: 'reports.bucket',
        cell: (r, f) => f.t(expiryBucket(r.days)),
        total: (_r, f) => f.t('term.total'),
      },
      { header: 'term.products', cell: (r) => name(r) },
      { header: 'term.batch', cell: (r) => r.batch_no ?? '—' },
      { header: 'term.expiryDate', cell: (r, f) => f.date(r.expiry_date) },
      { header: 'term.stock', align: 'right', cell: (r, f) => f.qty(r.qty, r) },
      {
        header: 'reports.costValue',
        align: 'right',
        cell: (r, f) => f.money(r.costValue),
        total: sum((r) => r.costValue),
      },
    ],
  }),
  def({
    id: 'dues',
    title: 'reports.dues',
    range: false,
    load: (db, _range, today) => duesReport(db, today),
    columns: [
      { header: 'customers.name', cell: (r) => r.name, total: (_r, f) => f.t('term.total') },
      { header: 'customers.phone', cell: (r, f) => (r.phone ? f.text(r.phone) : '—') },
      { header: 'customers.village', cell: (r) => r.village ?? '—' },
      { header: 'reports.since', cell: (r, f) => f.date(r.since) },
      { header: 'reports.bucket', cell: (r, f) => f.t(agingBucket(r.days)) },
      {
        header: 'term.due',
        align: 'right',
        cell: (r, f) => f.money(r.balance),
        total: sum((r) => r.balance),
      },
    ],
  }),
  def({
    id: 'payable',
    title: 'reports.payable',
    range: false,
    load: (db) => payableReport(db),
    columns: [
      { header: 'term.company', cell: (r) => r.name, total: (_r, f) => f.t('term.total') },
      {
        header: 'term.payable',
        align: 'right',
        cell: (r, f) => f.money(r.balance),
        total: sum((r) => r.balance),
      },
    ],
  }),
  def({
    id: 'top',
    title: 'reports.top',
    range: true,
    load: (db, range) => topProducts(db, range),
    columns: [
      { header: 'term.products', cell: (r) => name(r), total: (_r, f) => f.t('term.total') },
      { header: 'reports.soldQty', align: 'right', cell: (r, f) => f.qty(r.qty, r) },
      {
        header: 'term.sale',
        align: 'right',
        cell: (r, f) => f.money(r.total),
        total: sum((r) => r.total),
      },
      {
        header: 'term.profit',
        align: 'right',
        cell: (r, f) => f.money(r.profit),
        total: sum((r) => r.profit),
      },
    ],
  }),
  def({
    id: 'slow',
    title: 'reports.slow',
    range: false,
    load: (db, _range, today) => slowProducts(db, today),
    columns: [
      { header: 'term.products', cell: (r) => name(r) },
      { header: 'term.stock', align: 'right', cell: (r, f) => f.qty(r.qty, r) },
      {
        header: 'reports.lastSold',
        cell: (r, f) =>
          r.last_sold_at ? f.date(dhakaDateOf(r.last_sold_at)) : f.t('reports.neverSold'),
      },
    ],
  }),
  def({
    id: 'movements',
    title: 'reports.movements',
    range: true,
    load: (db, range) => movementsReport(db, range),
    columns: [
      { header: 'common.date', cell: (r, f) => f.date(dhakaDateOf(r.moved_at)) },
      { header: 'term.products', cell: (r) => name(r) },
      { header: 'term.batch', cell: (r) => r.batch_no ?? '—' },
      { header: 'products.movementType', cell: (r, f) => f.t(`movement.${r.type}`) },
      {
        header: 'stock.qty',
        align: 'right',
        cell: (r, f) => `${r.qty > 0 ? '+' : ''}${f.qty(r.qty, r)}`,
      },
    ],
  }),
  def({
    id: 'cash',
    title: 'reports.cash',
    range: true,
    load: (db, range) => cashBookReport(db, range),
    columns: [
      { header: 'common.date', cell: (r, f) => f.date(r.day), total: (_r, f) => f.t('term.total') },
      {
        header: 'cash.cashSales',
        align: 'right',
        cell: (r, f) => f.money(r.cashSales),
        total: sum((r) => r.cashSales),
      },
      {
        header: 'cash.dueCollected',
        align: 'right',
        cell: (r, f) => f.money(r.dueCollected),
        total: sum((r) => r.dueCollected),
      },
      {
        header: 'cash.type.income',
        align: 'right',
        cell: (r, f) => f.money(r.income + r.ownerDeposit),
        total: sum((r) => r.income + r.ownerDeposit),
      },
      {
        header: 'cash.paidToCompanies',
        align: 'right',
        cell: (r, f) => f.money(r.paidToCompanies),
        total: sum((r) => r.paidToCompanies),
      },
      {
        header: 'cash.type.expense',
        align: 'right',
        cell: (r, f) => f.money(r.expenses + r.refunds),
        total: sum((r) => r.expenses + r.refunds),
      },
      {
        header: 'cash.type.owner_withdraw',
        align: 'right',
        cell: (r, f) => f.money(r.ownerWithdraw),
        total: sum((r) => r.ownerWithdraw),
      },
      {
        // Part of the net: money moved to or from the mobile-banking drawer, and recharge cash.
        header: 'reports.cashOther',
        align: 'right',
        cell: (r, f) => f.money(r.fromMfs - r.toMfs + r.rechargeIn - r.rechargeOut),
        total: sum((r) => r.fromMfs - r.toMfs + r.rechargeIn - r.rechargeOut),
      },
      {
        header: 'reports.net',
        align: 'right',
        cell: (r, f) => f.money(r.net),
        total: sum((r) => r.net),
      },
    ],
  }),
];
