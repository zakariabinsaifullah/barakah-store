import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadAlertFacts } from '@/db/repos/alertsRepo';
import type { RepoCtx } from '@/db/repos/base';
import {
  addInboxSms,
  countNewInbox,
  DEFAULT_BRIDGE_PORT,
  getBridgeSettings,
  listInbox,
  setBridgeSettings,
  setInboxStatus,
} from '@/db/repos/bridgeRepo';
import { getDayCash } from '@/db/repos/cashRepo';
import { createCompany, getCompany, listCompanies } from '@/db/repos/companiesRepo';
import { createCustomer, getCustomer } from '@/db/repos/customersRepo';
import { deleteRechargeAccount } from '@/db/repos/deleteRepo';
import { ensureDevice } from '@/db/repos/deviceRepo';
import { getSpeakNumbers, numberInfo, setSpeakNumbers } from '@/db/repos/numberCheckRepo';
import { payCompany } from '@/db/repos/purchasesRepo';
import {
  buyLoad,
  createRechargeAccount,
  getRechargeAccount,
  listRechargeTxns,
  loadForCost,
  operatorOfNumber,
  rechargeRegister,
  rechargeReport,
  rechargeSummary,
  recordRecharge,
  setRechargeBalance,
  updateRechargeAccount,
  voidRechargeTxn,
} from '@/db/repos/rechargeRepo';
import { buildAlerts } from '@/domain/alerts';
import { createTestDb, type NodeDb } from '../helpers/nodeDb';

const TODAY = '2026-11-28';
let db: NodeDb;
let ctx: RepoCtx;
let gp: string;

beforeEach(async () => {
  db = createTestDb();
  ctx = (await ensureDevice(db, 'পিসি', () => new Date('2026-11-28T08:00:00Z'))).ctx;
  // ৳27.50 commission per ৳1,000.
  gp = await createRechargeAccount(ctx, {
    operator: 'gp',
    number: '01712345678',
    label: null,
    rate: 2750,
    low_alert: null,
    note: null,
  });
});
afterEach(() => db.close());

const balance = async (id: string) => (await getRechargeAccount(db, id))!.balance;

describe('flexiload', () => {
  it('guesses the operator from the number', () => {
    expect(operatorOfNumber('০১৭১২৩৪৫৬৭৮')).toBe('gp');
    expect(operatorOfNumber('+8801312345678')).toBe('gp');
    expect(operatorOfNumber('01812345678')).toBe('robi');
    expect(operatorOfNumber('01612345678')).toBe('airtel');
    expect(operatorOfNumber('01912345678')).toBe('banglalink');
    expect(operatorOfNumber('01512345678')).toBe('teletalk');
    expect(operatorOfNumber('0171')).toBeNull();
  });

  it('buys load on credit, recharges customers, and keeps the shop cash right', async () => {
    const dist = await createCompany(ctx, {
      name: 'GP Distributor',
      name_bn: null,
      kind: 'other',
      phone: null,
      address: null,
      note: null,
      recharge_operator: 'gp',
    });
    const robiCo = await createCompany(ctx, {
      name: 'Robi Distributor',
      name_bn: null,
      kind: 'other',
      phone: null,
      address: null,
      note: null,
      recharge_operator: 'robi',
    });
    expect((await listCompanies(db, { group: 'recharge' })).map((c) => c.name)).toEqual([
      'GP Distributor',
      'Robi Distributor',
    ]);
    expect(await listCompanies(db)).toEqual([]); // not goods suppliers
    expect(await listCompanies(db, { group: 'mfs' })).toEqual([]);

    // ৳10,000 of load costs ৳10,000 and arrives as ৳10,275; ৳4,000 paid now, ৳6,000 on credit.
    expect(loadForCost({ rate: 2750 }, 1_000_000)).toBe(1_027_500);
    const buy = await buyLoad(ctx, {
      accountId: gp,
      companyId: dist,
      load: 1_027_500,
      cost: 1_000_000,
      paid: 400_000,
    });
    expect(await balance(gp)).toBe(1_027_500);
    expect((await getCompany(db, dist))!.balance).toBe(600_000);
    await expect(
      buyLoad(ctx, { accountId: gp, companyId: robiCo, load: 1000, cost: 1000, paid: 0 }),
    ).rejects.toThrow('rechargeWrongCompany');
    await expect(
      buyLoad(ctx, { accountId: gp, companyId: dist, load: 1000, cost: 2000, paid: 0 }),
    ).rejects.toThrow('badAmount');

    // Recharges: ৳100 and ৳50 in cash, ৳200 on a customer's due.
    await recordRecharge(ctx, { accountId: gp, phone: '০১৭১১-১১১১১১', amount: 10_000 });
    const second = await recordRecharge(ctx, { accountId: gp, phone: '01711111111', amount: 5000 });
    const customer = await createCustomer(ctx, {
      name: 'করিম',
      phone: '01722222222',
      village: null,
      address: null,
      father_or_ref: null,
      credit_limit: 0,
      note: null,
      is_vip: false,
    });
    await expect(
      recordRecharge(ctx, { accountId: gp, phone: '01722222222', amount: 20_000, due: 20_000 }),
    ).rejects.toThrow('mfsDueNeedsCustomer');
    await recordRecharge(ctx, {
      accountId: gp,
      phone: '01722222222',
      amount: 20_000,
      due: 20_000,
      customerId: customer,
    });
    expect(await balance(gp)).toBe(1_027_500 - 35_000);
    expect((await getCustomer(db, customer))!.balance).toBe(20_000);
    await expect(
      recordRecharge(ctx, { accountId: gp, phone: '12345', amount: 1000 }),
    ).rejects.toThrow('badPhone');
    await expect(
      recordRecharge(ctx, { accountId: gp, phone: '01711111111', amount: 99_000_000 }),
    ).rejects.toThrow('rechargeLowBalance');

    // Shop drawer: ৳150 in from recharges, ৳4,000 out for load. Paying the rest is an ordinary company payment.
    let shop = (await getDayCash(db, TODAY)).flow;
    expect([shop.rechargeIn, shop.rechargeOut, shop.paidToCompanies]).toEqual([15_000, 400_000, 0]);
    await payCompany(ctx, { companyId: dist, amount: 600_000, method: 'cash' });
    expect((await getCompany(db, dist))!.balance).toBe(0);
    shop = (await getDayCash(db, TODAY)).flow;
    expect(shop.paidToCompanies).toBe(600_000);

    // One number's history, and the totals.
    expect((await listRechargeTxns(db, { phone: '01711111111' })).map((r) => r.amount)).toEqual([
      5000, 10_000,
    ]);
    expect(await rechargeSummary(db, { from: TODAY, to: TODAY })).toEqual({
      count: 3,
      recharged: 35_000,
      commissionEst: 275 + 138 + 550, // ৳2.75 + ৳1.38 (rounded) + ৳5.50
      due: 20_000,
      loadBought: 1_027_500,
      loadCost: 1_000_000,
    });

    // Cancelling a recharge gives the load back and takes the cash out again.
    await voidRechargeTxn(ctx, second);
    expect(await balance(gp)).toBe(1_027_500 - 30_000);
    expect((await getDayCash(db, TODAY)).flow.rechargeIn).toBe(10_000);
    expect((await rechargeSummary(db, {})).count).toBe(2);
    await expect(voidRechargeTxn(ctx, second)).rejects.toThrow('alreadyVoid');
    expect((await rechargeRegister(db, { from: TODAY, to: TODAY })).map((r) => r.amount)).toEqual([
      10_000, 20_000,
    ]);
    expect(await rechargeReport(db, { from: TODAY, to: TODAY }, 'operator')).toEqual([
      {
        label: 'gp',
        count: 2,
        recharged: 30_000,
        earned: 825,
        loadBought: 1_027_500,
        loadCost: 1_000_000,
      },
    ]);

    // Cancelling the purchase takes the load away and puts the unpaid part back on the account.
    await voidRechargeTxn(ctx, buy);
    expect(await balance(gp)).toBe(-30_000);
    expect((await getCompany(db, dist))!.balance).toBe(-600_000); // paid ৳6,000 that is no longer owed
    expect((await getDayCash(db, TODAY)).flow.rechargeOut).toBe(0);
  });

  it('matches the counted balance and only deletes an empty account', async () => {
    expect(await setRechargeBalance(ctx, { accountId: gp, actual: 50_000 })).toBe(50_000);
    // Below its warning level the account shows up in today's alerts.
    await updateRechargeAccount(ctx, gp, {
      operator: 'gp',
      number: '01712345678',
      label: null,
      rate: 2750,
      low_alert: 100_000,
      note: null,
    });
    const low = buildAlerts(await loadAlertFacts(db, TODAY, false), TODAY, 6).filter(
      (x) => x.kind === 'rechargeLow',
    );
    expect(low.map((x) => [x.name, x.amount, x.route])).toEqual([
      ['Grameenphone', 50_000, '/recharge/balance'],
    ]);
    expect(await setRechargeBalance(ctx, { accountId: gp, actual: 50_000 })).toBe(0);
    await expect(deleteRechargeAccount(ctx, gp)).rejects.toThrow('deleteHasBalance');
    await setRechargeBalance(ctx, { accountId: gp, actual: 0 });
    expect(await deleteRechargeAccount(ctx, gp)).toBe('hidden'); // it has history
    await expect(
      createRechargeAccount(ctx, {
        operator: 'gp',
        number: '01712345678',
        label: null,
        rate: 0,
        low_alert: null,
        note: null,
      }),
    ).rejects.toThrow('duplicate');
  });

  it('lets the number and the dial code be added later, and checks them when they are', async () => {
    // No number yet: allowed. A wrong one is refused.
    const robi = await createRechargeAccount(ctx, {
      operator: 'robi',
      number: '',
      label: null,
      rate: 0,
      low_alert: null,
      note: null,
    });
    expect((await getRechargeAccount(db, robi))!.number).toBe('');
    await expect(
      updateRechargeAccount(ctx, robi, {
        operator: 'robi',
        number: '12345',
        label: null,
        rate: 0,
        low_alert: null,
        note: null,
      }),
    ).rejects.toThrow('badPhone');
    await updateRechargeAccount(ctx, robi, {
      operator: 'robi',
      number: '০১৮১২৩৪৫৬৭৮',
      label: null,
      rate: 0,
      low_alert: null,
      note: null,
      dial_template: '*123*{number}*{amount}*{pin}#',
    });
    expect(await getRechargeAccount(db, robi)).toMatchObject({
      number: '01812345678',
      dial_template: '*123*{number}*{amount}*{pin}#',
    });
    await expect(
      updateRechargeAccount(ctx, robi, {
        operator: 'robi',
        number: '',
        label: null,
        rate: 0,
        low_alert: null,
        note: null,
        dial_template: '*123#',
      }),
    ).rejects.toThrow('badDialTemplate');
    // Leaving the code out of an update keeps it; an empty one clears it.
    await updateRechargeAccount(ctx, robi, {
      operator: 'robi',
      number: '',
      label: 'দোকান',
      rate: 0,
      low_alert: null,
      note: null,
    });
    expect((await getRechargeAccount(db, robi))!.dial_template).toBe(
      '*123*{number}*{amount}*{pin}#',
    );
    await updateRechargeAccount(ctx, robi, {
      operator: 'robi',
      number: '',
      label: null,
      rate: 0,
      low_alert: null,
      note: null,
      dial_template: '',
    });
    expect((await getRechargeAccount(db, robi))!.dial_template).toBeNull();
  });

  it('files an SMS under the time the phone received it, unless that time is not believable', async () => {
    // The helper app sends the time the phone got the message; a time in the future is ignored.
    const now = new Date('2026-11-29T10:00:00Z');
    await addInboxSms(db, { body: 'held', at: now.getTime() - 3_600_000 }, now);
    await addInboxSms(db, { body: 'bad clock', at: now.getTime() + 86_400_000 }, now);
    const times = Object.fromEntries(
      (await listInbox(db, 'all')).map((m) => [m.body, m.received_at.slice(0, 16)]),
    );
    expect(times).toMatchObject({ held: '2026-11-29T15:00', 'bad clock': '2026-11-29T16:00' });
  });

  it('keeps each SMS once in the inbox and remembers what was done with it', async () => {
    expect(await addInboxSms(db, { sender: 'bKash', body: ' Cash In Tk 500 ' })).toBe(true);
    expect(await addInboxSms(db, { sender: 'bKash', body: 'Cash In Tk 500' })).toBe(false); // the same again
    expect(await addInboxSms(db, { body: '' })).toBe(false);
    await addInboxSms(db, { body: 'Cash Out Tk 200' });
    expect(await countNewInbox(db)).toBe(2);
    const [latest] = await listInbox(db, 'new');
    await setInboxStatus(db, latest!.id, 'done');
    expect(await countNewInbox(db)).toBe(1);
    expect((await listInbox(db, 'done')).map((r) => r.body)).toEqual([latest!.body]);
    expect(await listInbox(db, 'all')).toHaveLength(2);
    // Off by default, with a sensible port.
    expect(await getBridgeSettings(db)).toEqual({
      enabled: false,
      port: DEFAULT_BRIDGE_PORT,
      token: '',
    });
    await setBridgeSettings(db, { enabled: true, port: 18000, token: 'abcd2345efgh' });
    expect(await getBridgeSettings(db)).toEqual({
      enabled: true,
      port: 18000,
      token: 'abcd2345efgh',
    });
  });

  it('knows a number: whose it is, how often it was used, and a repeat just now', async () => {
    await setRechargeBalance(ctx, { accountId: gp, actual: 1_000_000 });
    const info = (phone: string, amount: number) =>
      numberInfo(db, { phone, amount, service: 'recharge' }, new Date('2026-11-28T08:05:00Z'));
    // Never seen: new.
    expect(await info('01711111111', 5000)).toEqual({
      customerName: null,
      timesBefore: 0,
      repeatedJustNow: false,
    });
    await createCustomer(ctx, {
      name: 'করিম',
      phone: '01711111111',
      village: null,
      address: null,
      father_or_ref: null,
      credit_limit: 0,
      note: null,
      is_vip: false,
    });
    const first = await recordRecharge(ctx, { accountId: gp, phone: '01711111111', amount: 5000 });
    // Same number and amount five minutes later: flagged; another amount is not.
    expect(await info('০১৭১১১১১১১১', 5000)).toEqual({
      customerName: 'করিম',
      timesBefore: 1,
      repeatedJustNow: true,
    });
    expect((await info('01711111111', 10_000)).repeatedJustNow).toBe(false);
    // A cancelled recharge no longer counts.
    await voidRechargeTxn(ctx, first);
    expect(await info('01711111111', 5000)).toEqual({
      customerName: 'করিম',
      timesBefore: 0,
      repeatedJustNow: false,
    });
    // Reading aloud is on until switched off.
    expect(await getSpeakNumbers(db)).toBe(true);
    await setSpeakNumbers(db, false);
    expect(await getSpeakNumbers(db)).toBe(false);
  });
});
