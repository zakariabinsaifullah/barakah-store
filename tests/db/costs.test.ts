import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RepoCtx } from '@/db/repos/base';
import { getDayCash, listCashEntries, removeCashEntry } from '@/db/repos/cashRepo';
import {
  addFixedCost,
  addMonthlyCost,
  listFixedCosts,
  listMonthlyCosts,
  monthlyCostTotals,
  removeCost,
  shiftMonth,
  unpaidUsualCosts,
} from '@/db/repos/costsRepo';
import { ensureDevice } from '@/db/repos/deviceRepo';
import { profitLoss } from '@/db/repos/reportsRepo';
import { createTestDb, type NodeDb } from '../helpers/nodeDb';

const TODAY = '2026-11-29';
let db: NodeDb;
let ctx: RepoCtx;

beforeEach(async () => {
  db = createTestDb();
  ctx = (await ensureDevice(db, 'পিসি', () => new Date('2026-11-29T08:00:00Z'))).ctx;
});
afterEach(() => db.close());

describe('shop costs', () => {
  it('counts a monthly cost once in profit, and in the cash book only when paid from cash', async () => {
    // Rent from the drawer, internet from home, and a deposit that is only a record.
    const rent = await addMonthlyCost(ctx, {
      name: 'দোকান ভাড়া',
      amount: 500_000,
      month: '2026-11',
      paidOn: TODAY,
      fromCash: true,
    });
    await addMonthlyCost(ctx, {
      name: 'ইন্টারনেট বিল',
      amount: 80_000,
      month: '2026-11',
      paidOn: TODAY,
      fromCash: false,
    });
    await addFixedCost(ctx, { name: 'জামানত', amount: 20_000_000, paidOn: '2026-01-05' });

    expect((await getDayCash(db, TODAY)).flow.expenses).toBe(500_000);
    const pl = await profitLoss(db, { from: TODAY, to: TODAY });
    expect(pl.totalExpenses).toBe(580_000);
    expect(pl.expenses.map((e) => e.category)).toEqual(['দোকান ভাড়া', 'ইন্টারনেট বিল']);
    expect((await listFixedCosts(db)).map((c) => c.amount)).toEqual([20_000_000]);
    expect(await monthlyCostTotals(db, '2026-11')).toEqual([{ month: '2026-11', total: 580_000 }]);

    // The cash-book half cannot be removed on its own; removing the cost removes both.
    const [cashRow] = await listCashEntries(db, TODAY);
    await expect(removeCashEntry(ctx, cashRow!.id)).rejects.toThrow('costLinked');
    await removeCost(ctx, rent);
    expect((await getDayCash(db, TODAY)).flow.expenses).toBe(0);
    expect((await profitLoss(db, { from: TODAY, to: TODAY })).totalExpenses).toBe(80_000);
    expect((await listMonthlyCosts(db, '2026-11')).map((c) => c.name)).toEqual(['ইন্টারনেট বিল']);
  });

  it('reminds about a usual bill that has no row for the month yet', async () => {
    const bill = (name: string, month: string, amount: number) =>
      addMonthlyCost(ctx, { name, amount, month, paidOn: TODAY, fromCash: false });
    await bill('দোকান ভাড়া', '2026-09', 450_000);
    await bill('দোকান ভাড়া', '2026-10', 500_000);
    await bill('বিদ্যুৎ বিল', '2026-10', 120_000);
    await bill('বিদ্যুৎ বিল', '2026-11', 130_000);
    // Rent is missing for November, at last month's amount; electricity is already there.
    expect(await unpaidUsualCosts(db, '2026-11')).toEqual([
      { name: 'দোকান ভাড়া', amount: 500_000 },
    ]);
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
  });
});
