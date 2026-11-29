import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadAlertFacts } from '@/db/repos/alertsRepo';
import type { RepoCtx } from '@/db/repos/base';
import { getDayCash } from '@/db/repos/cashRepo';
import { createCompany, createSr, getCompany, listCompanies } from '@/db/repos/companiesRepo';
import { createCustomer, getCustomer } from '@/db/repos/customersRepo';
import { deleteMfsAccount } from '@/db/repos/deleteRepo';
import { ensureDevice } from '@/db/repos/deviceRepo';
import {
  addMfsCommission,
  createMfsAccount,
  getMfsAccount,
  getMfsDayCash,
  getMfsLimits,
  listMfsAccounts,
  listMfsTxns,
  MFS_PROVIDERS,
  mfsCashBalance,
  mfsCommission,
  mfsDayTotalForPhone,
  mfsRegister,
  mfsReport,
  mfsSummary,
  mfsWalletFlows,
  recordAgentFloat,
  recordMfsTxn,
  setMfsCash,
  setMfsLimits,
  settleAgent,
  setWalletBalance,
  transferMfsCash,
  updateMfsAccount,
  voidMfsTxn,
} from '@/db/repos/mfsRepo';
import { buildAlerts } from '@/domain/alerts';
import { createTestDb, type NodeDb } from '../helpers/nodeDb';

const TODAY = '2026-11-28';
let db: NodeDb;
let ctx: RepoCtx;
let agent: string;
let personal: string;

beforeEach(async () => {
  db = createTestDb();
  ctx = (await ensureDevice(db, 'পিসি', () => new Date('2026-11-28T08:00:00Z'))).ctx;
  const base = { number: '01712345678', label: null, low_alert: null, note: null };
  // ৳4.10 per thousand on cash in, ৳4.00 on cash out.
  agent = await createMfsAccount(ctx, {
    ...base,
    provider: 'bkash',
    account_type: 'agent',
    cash_in_rate: 410,
    cash_out_rate: 400,
  });
  personal = await createMfsAccount(ctx, {
    ...base,
    provider: 'bkash',
    account_type: 'personal',
    cash_in_rate: 0,
    cash_out_rate: 0,
  });
});
afterEach(() => db.close());

const wallet = async (id: string) => (await getMfsAccount(db, id))!.balance;

describe('mobile banking', () => {
  it('moves e-money and cash the right way for each kind of transaction', async () => {
    // One number can serve several accounts, but not the same account twice.
    await expect(
      createMfsAccount(ctx, {
        provider: 'bkash',
        account_type: 'agent',
        number: '০১৭১২৩৪৫৬৭৮',
        label: null,
        cash_in_rate: 0,
        cash_out_rate: 0,
        low_alert: null,
        note: null,
      }),
    ).rejects.toThrow('duplicate');

    expect(await setWalletBalance(ctx, { accountId: agent, actual: 5_000_000 })).toBe(5_000_000); // ৳50,000 to start
    await setWalletBalance(ctx, { accountId: personal, actual: 1_000_000 });
    await transferMfsCash(ctx, { amount: 2_000_000, direction: 'toMfs' }); // ৳20,000 from the shop drawer

    // Cash in ৳10,000: wallet down, drawer up.
    await recordMfsTxn(ctx, {
      accountId: agent,
      type: 'cash_in',
      amount: 1_000_000,
      customerPhone: '০১৮১১-১১১১১১',
      trxId: 'AB12',
    });
    expect(await wallet(agent)).toBe(4_000_000);
    expect(await mfsCashBalance(db)).toBe(3_000_000);
    // The same TrxID again (typed by hand, then recorded from its SMS) is refused.
    await expect(
      recordMfsTxn(ctx, { accountId: agent, type: 'cash_in', amount: 1_000_000, trxId: ' ab12 ' }),
    ).rejects.toThrow('mfsDuplicateTrx');
    expect(await wallet(agent)).toBe(4_000_000);
    // Cash out ৳5,000: wallet up, drawer down.
    await recordMfsTxn(ctx, { accountId: agent, type: 'cash_out', amount: 500_000 });
    expect(await wallet(agent)).toBe(4_500_000);
    expect(await mfsCashBalance(db)).toBe(2_500_000);
    // Send money ৳1,000 from the personal account: ৳5 provider fee, ৳10 taken from the customer.
    await recordMfsTxn(ctx, {
      accountId: personal,
      type: 'send_money',
      amount: 100_000,
      fee: 500,
      charge: 1000,
    });
    expect(await wallet(personal)).toBe(899_500);
    expect(await mfsCashBalance(db)).toBe(2_601_000);

    // Sending from an agent account earns the cash-in commission; from a personal one, nothing.
    const rates = { cash_in_rate: 410, cash_out_rate: 400 };
    expect(mfsCommission({ ...rates, account_type: 'agent' }, 'send_money', 1_000_000)).toBe(4100);
    expect(mfsCommission({ ...rates, account_type: 'agent' }, 'cash_in', 1_000_000)).toBe(4100);
    expect(mfsCommission({ ...rates, account_type: 'personal' }, 'send_money', 1_000_000)).toBe(0);
    // A wallet cannot go below zero unless confirmed.
    await expect(
      recordMfsTxn(ctx, { accountId: personal, type: 'cash_in', amount: 9_000_000 }),
    ).rejects.toThrow('mfsLowWallet');
    await expect(
      recordMfsTxn(ctx, { accountId: agent, type: 'cash_in', amount: 0 }),
    ).rejects.toThrow('badAmount');

    const rows = await listMfsTxns(db, { from: TODAY, to: TODAY, type: 'cash_in' });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      customer_phone: '01811111111',
      trx_id: 'AB12',
      commission_est: 4100,
      provider: 'bkash',
    });
    expect(await listMfsTxns(db, { search: 'ab12' })).toHaveLength(1);
    expect(await listMfsTxns(db, { search: '০১৮১১' })).toHaveLength(1);

    // Per wallet: cash in and cash out side by side.
    expect(await mfsWalletFlows(db, { from: TODAY })).toEqual(
      [
        {
          account_id: agent,
          cashIn: 1_000_000,
          cashInCount: 1,
          cashOut: 500_000,
          cashOutCount: 1,
          sendMoney: 0,
          sendMoneyCount: 0,
        },
        {
          account_id: personal,
          cashIn: 0,
          cashInCount: 0,
          cashOut: 0,
          cashOutCount: 0,
          sendMoney: 100_000,
          sendMoneyCount: 1,
        },
      ].sort((x, y) => x.account_id.localeCompare(y.account_id)),
    );
    await addMfsCommission(ctx, { accountId: agent, amount: 6000 });
    expect(await mfsSummary(db, { from: TODAY, to: TODAY })).toEqual({
      count: 3,
      cashIn: 1_000_000,
      cashOut: 500_000,
      sendMoney: 100_000,
      charges: 500, // ৳10 charge − ৳5 fee
      commissionEst: 6100, // ৳41 + ৳20
      commissionReceived: 6000,
      due: 0,
    });
  });

  it('puts an unpaid cash in on the customer due, and cancelling undoes everything', async () => {
    await setWalletBalance(ctx, { accountId: agent, actual: 1_000_000 });
    const customer = await createCustomer(ctx, {
      name: 'করিম',
      phone: '01711111111',
      village: null,
      address: null,
      father_or_ref: null,
      credit_limit: 0,
      note: null,
      is_vip: false,
    });
    const due = async () => (await getCustomer(db, customer))!.balance;

    await expect(
      recordMfsTxn(ctx, { accountId: agent, type: 'cash_in', amount: 200_000, due: 50_000 }),
    ).rejects.toThrow('mfsDueNeedsCustomer');
    // ৳2,000 cash in; ৳1,500 paid now, ৳500 later.
    const id = await recordMfsTxn(ctx, {
      accountId: agent,
      type: 'cash_in',
      amount: 200_000,
      due: 50_000,
      customerId: customer,
    });
    expect(await wallet(agent)).toBe(800_000);
    expect(await mfsCashBalance(db)).toBe(150_000);
    expect(await due()).toBe(50_000);
    expect((await listMfsTxns(db, { customerId: customer }))[0]).toMatchObject({
      customer_name: 'করিম',
      customer_phone: '01711111111',
      due_amount: 50_000,
      voided: 0,
    });

    await voidMfsTxn(ctx, id);
    expect(await wallet(agent)).toBe(1_000_000);
    expect(await mfsCashBalance(db)).toBe(0);
    expect(await due()).toBe(0);
    expect((await listMfsTxns(db, {}))[0]).toMatchObject({ id, voided: 1 });
    expect((await mfsSummary(db, {})).count).toBe(0);
    expect((await mfsSummary(db, {})).cashIn).toBe(0);
    await expect(voidMfsTxn(ctx, id)).rejects.toThrow('alreadyVoid');
  });

  it('keeps the two cash drawers separate and lets each be counted', async () => {
    await setWalletBalance(ctx, { accountId: agent, actual: 1_000_000 });
    await transferMfsCash(ctx, { amount: 500_000, direction: 'toMfs' });
    await transferMfsCash(ctx, { amount: 100_000, direction: 'toShop' });
    await recordMfsTxn(ctx, { accountId: agent, type: 'cash_out', amount: 300_000 });
    await recordMfsTxn(ctx, { accountId: agent, type: 'cash_in', amount: 50_000 });

    // The shop drawer sees only the transfers.
    const shop = await getDayCash(db, TODAY);
    expect(shop.flow.toMfs).toBe(500_000);
    expect(shop.flow.fromMfs).toBe(100_000);
    expect(shop.closing).toBe(-400_000);

    // Counted ৳1,480 in the mobile-banking drawer where the app says ৳1,500: ৳20 short.
    expect(await setMfsCash(ctx, { actual: 148_000 })).toBe(-2000);
    expect(await getMfsDayCash(db, TODAY)).toEqual({
      opening: 0,
      fromCustomers: 50_000,
      toCustomers: 300_000,
      fromShop: 500_000,
      toShop: 100_000,
      agents: 0,
      adjusted: -2000,
      closing: 148_000,
    });
    // Both drawers together hold what the shop drawer lost plus what customers brought, net.
    expect(shop.closing + (await mfsCashBalance(db))).toBe(-400_000 + 148_000);
  });

  it('takes float from an agent on credit and settles it from the mobile-banking drawer', async () => {
    const dist = await createCompany(ctx, {
      name: 'bKash Distributor',
      name_bn: null,
      kind: 'other',
      phone: null,
      address: null,
      note: null,
      mfs_provider: 'bkash',
    });
    const square = await createCompany(ctx, {
      name: 'Square',
      name_bn: null,
      kind: 'pharma',
      phone: null,
      address: null,
      note: null,
    });
    const dsr = await createSr(ctx, dist, {
      name: 'রাজু',
      phone: '01912345678',
      phone2: null,
      visit_days: [],
      visit_note: null,
      note: null,
    });
    const owed = async () => (await getCompany(db, dist))!.balance;

    // Distributors have their own list and stay out of the medicine and purchase lists.
    expect((await listCompanies(db, { group: 'mfs' })).map((c) => c.name)).toEqual([
      'bKash Distributor',
    ]);
    expect((await listCompanies(db, { group: 'variety' })).map((c) => c.name)).toEqual([]);
    expect((await listCompanies(db)).map((c) => c.name)).toEqual(['Square']);

    await transferMfsCash(ctx, { amount: 3_000_000, direction: 'toMfs' });
    // ৳50,000 of e-money from the agent: ৳20,000 paid now, ৳30,000 on credit.
    const buy = await recordAgentFloat(ctx, {
      accountId: agent,
      companyId: dist,
      srId: dsr,
      type: 'b2b_buy',
      amount: 5_000_000,
      cash: 2_000_000,
    });
    expect(await wallet(agent)).toBe(5_000_000);
    expect(await mfsCashBalance(db)).toBe(1_000_000);
    expect(await owed()).toBe(3_000_000);
    // Pay ৳10,000 of it later, from the mobile-banking drawer.
    const paid = await settleAgent(ctx, {
      companyId: dist,
      srId: dsr,
      amount: 1_000_000,
      direction: 'pay',
    });
    expect(await mfsCashBalance(db)).toBe(0);
    expect(await owed()).toBe(2_000_000);
    // Give ৳30,000 of e-money back and take no cash: the account swings to the shop's favour.
    await recordAgentFloat(ctx, {
      accountId: agent,
      companyId: dist,
      type: 'b2b_return',
      amount: 3_000_000,
      cash: 0,
    });
    expect(await wallet(agent)).toBe(2_000_000);
    expect(await owed()).toBe(-1_000_000);
    await settleAgent(ctx, { companyId: dist, amount: 1_000_000, direction: 'receive' });
    expect(await owed()).toBe(0);
    expect(await mfsCashBalance(db)).toBe(1_000_000);

    // None of this touches the shop drawer except the first transfer.
    const shop = (await getDayCash(db, TODAY)).flow;
    expect(shop.paidToCompanies).toBe(0);
    expect(shop.toMfs).toBe(3_000_000);
    expect((await getMfsDayCash(db, TODAY)).agents).toBe(2_000_000); // 20,000 + 10,000 − 10,000

    const rows = await listMfsTxns(db, { agentsOnly: true });
    expect(rows).toHaveLength(4);
    expect(rows.at(-1)).toMatchObject({
      txn_type: 'b2b_buy',
      company_name: 'bKash Distributor',
      sr_name: 'রাজু',
      due_amount: 3_000_000,
    });

    // Cancelling undoes the wallet, the drawer and the distributor's account.
    await voidMfsTxn(ctx, paid);
    expect(await owed()).toBe(1_000_000);
    await voidMfsTxn(ctx, buy);
    expect(await wallet(agent)).toBe(-3_000_000);
    expect(await owed()).toBe(-2_000_000);

    // Any provider in the list works the same way, for the company and for its wallet.
    const upayCo = await createCompany(ctx, {
      name: 'Upay Distributor',
      name_bn: null,
      kind: 'other',
      phone: null,
      address: null,
      note: null,
      mfs_provider: 'upay',
    });
    const upay = await createMfsAccount(ctx, {
      provider: 'upay',
      account_type: 'agent',
      number: '01712345678',
      label: null,
      cash_in_rate: 0,
      cash_out_rate: 0,
      low_alert: null,
      note: null,
    });
    await recordAgentFloat(ctx, {
      accountId: upay,
      companyId: upayCo,
      type: 'b2b_buy',
      amount: 100_000,
      cash: 0,
    });
    expect(await wallet(upay)).toBe(100_000);
    expect((await getCompany(db, upayCo))!.balance).toBe(100_000);
    expect(MFS_PROVIDERS.every((k) => /^[a-z]+$/.test(k))).toBe(true);

    // A Nagad wallet cannot take float from a bKash distributor, nor a medicine company give any.
    const nagad = await createMfsAccount(ctx, {
      provider: 'nagad',
      account_type: 'agent',
      number: '01712345678',
      label: null,
      cash_in_rate: 0,
      cash_out_rate: 0,
      low_alert: null,
      note: null,
    });
    await expect(
      recordAgentFloat(ctx, {
        accountId: nagad,
        companyId: dist,
        type: 'b2b_buy',
        amount: 1000,
        cash: 0,
      }),
    ).rejects.toThrow('mfsWrongAgent');
    await expect(
      recordAgentFloat(ctx, {
        accountId: agent,
        companyId: square,
        type: 'b2b_buy',
        amount: 1000,
        cash: 0,
      }),
    ).rejects.toThrow('notFound');
    await expect(
      recordAgentFloat(ctx, {
        accountId: agent,
        companyId: dist,
        type: 'b2b_buy',
        amount: 1000,
        cash: 2000,
      }),
    ).rejects.toThrow('badAmount');
  });

  it('warns on low wallets, adds up one number for the day, and reports by provider', async () => {
    await updateMfsAccount(ctx, agent, {
      provider: 'bkash',
      account_type: 'agent',
      number: '01712345678',
      label: null,
      cash_in_rate: 410,
      cash_out_rate: 400,
      low_alert: 500_000,
      note: null,
    });
    await setWalletBalance(ctx, { accountId: agent, actual: 1_000_000 });
    const lowKeys = async () =>
      buildAlerts(await loadAlertFacts(db, TODAY, false), TODAY, 6)
        .filter((x) => x.kind === 'mfsLow')
        .map((x) => [x.name, x.amount]);
    expect(await lowKeys()).toEqual([]);

    await recordMfsTxn(ctx, {
      accountId: agent,
      type: 'cash_in',
      amount: 400_000,
      customerPhone: '01811111111',
    });
    const second = await recordMfsTxn(ctx, {
      accountId: agent,
      type: 'cash_in',
      amount: 300_000,
      customerPhone: '+8801811111111',
    });
    await recordMfsTxn(ctx, {
      accountId: agent,
      type: 'cash_out',
      amount: 100_000,
      customerPhone: '01811111111',
    });
    expect(await lowKeys()).toEqual([['bKash', 400_000]]); // below the ৳5,000 level

    expect(await mfsDayTotalForPhone(db, '০১৮১১১১১১১১', TODAY)).toEqual({
      cashIn: 700_000,
      cashOut: 100_000,
    });
    await voidMfsTxn(ctx, second);
    expect(await mfsDayTotalForPhone(db, '01811111111', TODAY)).toEqual({
      cashIn: 400_000,
      cashOut: 100_000,
    });
    expect(await mfsDayTotalForPhone(db, '01999999999', TODAY)).toEqual({ cashIn: 0, cashOut: 0 });

    // A wallet can be added before its number is known; a wrong number is still refused.
    const later = await createMfsAccount(ctx, {
      provider: 'nagad',
      account_type: 'agent',
      number: '',
      label: null,
      cash_in_rate: 0,
      cash_out_rate: 0,
      low_alert: null,
      note: null,
    });
    expect((await getMfsAccount(db, later))!.number).toBe('');
    await expect(
      updateMfsAccount(ctx, later, {
        provider: 'nagad',
        account_type: 'agent',
        number: '999',
        label: null,
        cash_in_rate: 0,
        cash_out_rate: 0,
        low_alert: null,
        note: null,
      }),
    ).rejects.toThrow('badPhone');
    await deleteMfsAccount(ctx, later);

    // A wallet holding e-money cannot be deleted; an empty one with history is only hidden.
    await expect(deleteMfsAccount(ctx, agent)).rejects.toThrow('deleteHasBalance');
    expect(await deleteMfsAccount(ctx, personal)).toBe('deleted');
    expect(
      (await listMfsAccounts(db, { includeInactive: true })).map((x) => x.account_type),
    ).toEqual(['agent']);

    await setMfsLimits(db, { cashIn: 2_500_000, cashOut: 0 });
    expect(await getMfsLimits(db)).toEqual({ cashIn: 2_500_000, cashOut: 0 });

    await addMfsCommission(ctx, { accountId: agent, amount: 2000 });
    expect(await mfsReport(db, { from: TODAY, to: TODAY }, 'provider')).toEqual([
      {
        label: 'bkash',
        count: 2,
        cashIn: 400_000,
        cashOut: 100_000,
        sendMoney: 0,
        earned: 2040,
        commission: 2000,
      }, // ৳16.40 + ৳4
    ]);
    expect((await mfsReport(db, { from: TODAY, to: TODAY }, 'day'))[0]).toMatchObject({
      label: TODAY,
      count: 2,
    });
    expect(
      (await mfsRegister(db, { from: TODAY, to: TODAY })).map((x) => [x.txn_type, x.amount]),
    ).toEqual([
      ['cash_in', 400_000],
      ['cash_out', 100_000],
    ]);
  });
});
