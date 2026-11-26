/**
 * Demo shop for manual testing: ~300 products, 100 customers, companies and SRs.
 * Everything goes through the normal repositories, so it syncs and behaves like real data.
 * The numbers are random but repeatable (fixed seed).
 */
import type { RepoCtx } from '@/db/repos/base';
import { SyncBatch } from '@/db/repos/base';
import { createCompany, createSr } from '@/db/repos/companiesRepo';
import { createCustomerInto } from '@/db/repos/customersRepo';
import { receivePayment } from '@/db/repos/ledgerRepo';
import { listProducts, openingStockInto, type ProductInput } from '@/db/repos/productsRepo';
import { createSale } from '@/db/repos/salesRepo';
import { listCustomers } from '@/db/repos/customersRepo';
import { addDays, lastDayOfMonth, type Ymd } from '@/domain/dates';
import { newId } from '@/domain/ids';
import { buildSearchText } from '@/domain/search';

function rng(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PHARMA = [
  'Square',
  'Beximco',
  'Incepta',
  'Renata',
  'ACI',
  'Opsonin',
  'Eskayef',
  'Aristopharma',
];
const FMCG = ['Unilever', 'Pran', 'Akij', 'Square Toiletries'];

const GENERICS: [generic: string, stem: string, strengths: string[], form: string][] = [
  ['Paracetamol', 'Para', ['500 mg', '665 mg'], 'tablet'],
  ['Paracetamol', 'Para', ['120 mg/5 ml'], 'syrup'],
  ['Omeprazole', 'Ome', ['20 mg', '40 mg'], 'capsule'],
  ['Esomeprazole', 'Eso', ['20 mg', '40 mg'], 'capsule'],
  ['Cetirizine', 'Ceti', ['10 mg'], 'tablet'],
  ['Azithromycin', 'Azi', ['250 mg', '500 mg'], 'tablet'],
  ['Amoxicillin', 'Amo', ['250 mg', '500 mg'], 'capsule'],
  ['Metformin', 'Met', ['500 mg', '850 mg'], 'tablet'],
  ['Losartan', 'Losa', ['25 mg', '50 mg'], 'tablet'],
  ['Amlodipine', 'Amlo', ['5 mg', '10 mg'], 'tablet'],
  ['Montelukast', 'Monte', ['10 mg'], 'tablet'],
  ['Salbutamol', 'Salbu', ['2 mg/5 ml'], 'syrup'],
  ['Diclofenac', 'Diclo', ['50 mg'], 'tablet'],
  ['Ciprofloxacin', 'Cipro', ['500 mg'], 'tablet'],
  ['Domperidone', 'Dom', ['10 mg'], 'tablet'],
  ['Vitamin B Complex', 'Bico', ['—'], 'tablet'],
  ['Calcium + Vitamin D', 'Cal', ['500 mg'], 'tablet'],
  ['Clotrimazole', 'Clo', ['1%'], 'cream'],
  ['Chloramphenicol', 'Chlor', ['0.5%'], 'drop'],
  ['Ranitidine', 'Rani', ['150 mg'], 'tablet'],
];
const USES: Record<string, string> = {
  Paracetamol: 'জ্বর, ব্যথা',
  Omeprazole: 'গ্যাস্ট্রিক, অ্যাসিডিটি',
  Esomeprazole: 'গ্যাস্ট্রিক, অ্যাসিডিটি',
  Cetirizine: 'অ্যালার্জি, সর্দি',
  Azithromycin: 'ইনফেকশন (অ্যান্টিবায়োটিক)',
  Amoxicillin: 'ইনফেকশন (অ্যান্টিবায়োটিক)',
  Metformin: 'ডায়াবেটিস',
  Losartan: 'প্রেসার',
  Amlodipine: 'প্রেসার',
  Montelukast: 'হাঁপানি, অ্যালার্জি',
  Salbutamol: 'হাঁপানি, শ্বাসকষ্ট',
  Diclofenac: 'ব্যথা',
  Ciprofloxacin: 'ইনফেকশন (অ্যান্টিবায়োটিক)',
  Domperidone: 'বমি, পেট ফাঁপা',
  'Vitamin B Complex': 'ভিটামিন',
  'Calcium + Vitamin D': 'ক্যালসিয়াম',
  Clotrimazole: 'চর্মরোগ, ফাঙ্গাস',
  Chloramphenicol: 'চোখের ইনফেকশন',
  Ranitidine: 'গ্যাস্ট্রিক',
};
const SUFFIXES = [
  'max',
  'fast',
  'plus',
  'cap',
  'tin',
  'dol',
  'lex',
  'gen',
  'cin',
  'zol',
  'vit',
  'pro',
];

const VARIETY: [name: string, bn: string, category: string, mrpTaka: number][] = [
  ['Lux Soap 100g', 'লাক্স সাবান', 'সাবান', 60],
  ['Lifebuoy Soap 100g', 'লাইফবয় সাবান', 'সাবান', 55],
  ['Wheel Washing Powder 500g', 'হুইল পাউডার', 'ডিটারজেন্ট', 70],
  ['Rin Powder 500g', 'রিন পাউডার', 'ডিটারজেন্ট', 95],
  ['Sunsilk Shampoo 180ml', 'সানসিল্ক শ্যাম্পু', 'কসমেটিক্স', 220],
  ['Parachute Coconut Oil 200ml', 'প্যারাসুট তেল', 'কসমেটিক্স', 190],
  ['Pepsodent Toothpaste 100g', 'পেপসোডেন্ট', 'কসমেটিক্স', 110],
  ['Closeup Toothpaste 100g', 'ক্লোজআপ', 'কসমেটিক্স', 120],
  ['Pran Potato Cracker', 'প্রাণ পটেটো ক্র্যাকার', 'বিস্কুট', 15],
  ['Energy Plus Biscuit', 'এনার্জি প্লাস বিস্কুট', 'বিস্কুট', 20],
  ['Olympic Tip Biscuit', 'টিপ বিস্কুট', 'বিস্কুট', 10],
  ['Pran Frooto 250ml', 'ফ্রুটো', 'পানীয়', 30],
  ['Mojo 250ml', 'মোজো', 'পানীয়', 25],
  ['Mum Water 500ml', 'মাম পানি', 'পানীয়', 20],
  ['Savlon Antiseptic 112ml', 'স্যাভলন', 'স্বাস্থ্য', 75],
  ['Dettol Soap 75g', 'ডেটল সাবান', 'সাবান', 65],
  ['Senora Sanitary Napkin', 'সেনোরা', 'স্বাস্থ্য', 130],
  ['Pampers Diaper M 5pcs', 'প্যাম্পার্স ডায়াপার', 'শিশু', 180],
  ['Cerelac 400g', 'সেরেলাক', 'শিশু', 480],
  ['Horlicks 200g', 'হরলিক্স', 'খাবার', 260],
  ['Ispahani Mirzapore Tea 200g', 'মির্জাপুর চা', 'খাবার', 130],
  ['Radhuni Turmeric 100g', 'রাঁধুনী হলুদ', 'মসলা', 60],
  ['Fresh Salt 1kg', 'ফ্রেশ লবণ', 'মসলা', 42],
  ['Matchbox', 'দিয়াশলাই', 'অন্যান্য', 2],
  ['Mosquito Coil', 'মশার কয়েল', 'অন্যান্য', 8],
];

const FIRST = [
  'রহিম',
  'করিম',
  'সালাম',
  'জব্বার',
  'আনোয়ার',
  'মিজান',
  'শফিক',
  'রফিক',
  'হাসান',
  'হোসেন',
  'নাসির',
  'জসিম',
  'কামাল',
  'জামাল',
  'বাবুল',
  'আয়েশা',
  'ফাতেমা',
  'রোকেয়া',
  'সালমা',
  'নাসরিন',
];
const LAST = ['মিয়া', 'উদ্দিন', 'হোসেন', 'আলী', 'শেখ', 'মোল্লা', 'সরকার', 'খান', 'বেগম', 'খাতুন'];
const VILLAGES = [
  'উত্তরপাড়া',
  'দক্ষিণপাড়া',
  'পূর্বপাড়া',
  'বাজারপাড়া',
  'নয়াপাড়া',
  'চরপাড়া',
  'মধ্যপাড়া',
  'হাটখোলা',
];
const SR_NAMES = ['মো. সোহেল', 'মো. রুবেল', 'মো. শাহিন', 'মো. মামুন', 'মো. রাসেল', 'মো. সুমন'];

export interface DemoSummary {
  companies: number;
  srs: number;
  products: number;
  customers: number;
}

export async function seedDemo(ctx: RepoCtx, today: Ymd): Promise<DemoSummary> {
  const rand = rng(20261126);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(rand() * list.length)] as T;
  const int = (min: number, max: number) => min + Math.floor(rand() * (max - min + 1));
  const endOfMonth = (ymd: Ymd): Ymd =>
    `${ymd.slice(0, 8)}${lastDayOfMonth(Number(ymd.slice(0, 4)), Number(ymd.slice(5, 7)))}`;

  // Companies and SRs
  const companyIds: Record<string, string> = {};
  let srs = 0;
  for (const [i, name] of [...PHARMA, ...FMCG].entries()) {
    const id = await createCompany(ctx, {
      name,
      name_bn: null,
      kind: i < PHARMA.length ? 'pharma' : 'fmcg',
      phone: null,
      address: null,
      note: null,
    });
    companyIds[name] = id;
    await createSr(ctx, id, {
      name: SR_NAMES[i % SR_NAMES.length] as string,
      phone: `0171${String(1000000 + i * 7919).slice(0, 7)}`,
      phone2: null,
      visit_days: [(i * 2) % 7, (i * 2 + 3) % 7],
      visit_note: null,
      note: null,
    });
    srs += 1;
  }

  // Products
  const products: ProductInput[] = [];
  const used = new Set<string>();
  while (products.length < 275) {
    const [generic, stem, strengths, form] = pick(GENERICS);
    const name = `${stem}${pick(SUFFIXES)}`;
    const strength = pick(strengths);
    const company = pick(PHARMA);
    const key = `${name}|${strength}|${form}|${company}`;
    if (used.has(key)) continue;
    used.add(key);
    const solid = form === 'tablet' || form === 'capsule';
    const unitMrp = int(1, 30) * 100;
    products.push({
      kind: 'medicine',
      name,
      name_bn: null,
      company_id: companyIds[company] as string,
      generic_name: generic,
      strength,
      dosage_form: form,
      category: null,
      base_unit: solid ? 'pcs' : form === 'cream' ? 'tube' : 'bottle',
      pack_unit: solid ? 'strip' : null,
      units_per_pack: solid ? pick([10, 10, 10, 14, 6]) : 1,
      mrp_per_pack: solid ? unitMrp * 10 : int(30, 250) * 100,
      purchase_price_per_pack: null,
      reorder_level: solid ? pick([0, 20, 30, 50]) : pick([0, 2, 3]),
      track_expiry: true,
      allow_loose_sale: true,
      rx_required: ['Azithromycin', 'Amoxicillin', 'Ciprofloxacin'].includes(generic),
      rack: `তাক ${int(1, 8)}`,
      barcode: null,
      note: null,
    });
  }
  for (const [name, bn, category, mrp] of VARIETY) {
    products.push({
      kind: 'variety',
      name,
      name_bn: bn,
      company_id: companyIds[pick(FMCG)] as string,
      generic_name: null,
      strength: null,
      dosage_form: null,
      category,
      base_unit: 'pcs',
      pack_unit: null,
      units_per_pack: 1,
      mrp_per_pack: mrp * 100,
      purchase_price_per_pack: null,
      reorder_level: pick([0, 5, 10]),
      track_expiry: false,
      allow_loose_sale: true,
      rx_required: false,
      rack: `তাক ${int(9, 12)}`,
      barcode: null,
      note: null,
    });
  }

  // Written in chunks: each chunk is one transaction.
  for (let start = 0; start < products.length; start += 50) {
    const batch = new SyncBatch(ctx);
    for (const p of products.slice(start, start + 50)) {
      const cost = Math.round((p.mrp_per_pack * int(80, 90)) / 100);
      const medicine = p.kind === 'medicine';
      const id = newId();
      batch.insert('products', {
        id,
        kind: p.kind,
        name: p.name,
        name_bn: p.name_bn,
        company_id: p.company_id,
        generic_name: p.generic_name,
        strength: p.strength,
        dosage_form: p.dosage_form,
        indication: p.generic_name ? (USES[p.generic_name] ?? null) : null,
        category: p.category,
        base_unit: p.base_unit,
        pack_unit: p.pack_unit,
        units_per_pack: p.units_per_pack,
        mrp_per_pack: p.mrp_per_pack,
        purchase_price_per_pack: cost,
        reorder_level: p.reorder_level,
        track_expiry: p.track_expiry ? 1 : 0,
        allow_loose_sale: 1,
        rx_required: p.rx_required ? 1 : 0,
        rack: p.rack,
        search_text: buildSearchText(
          p.name,
          p.name_bn,
          medicine ? p.generic_name : p.category,
          p.strength,
          p.generic_name ? USES[p.generic_name] : null,
        ),
      });
      // A realistic mix: some out of stock, some low, some expired or expiring.
      const roll = rand();
      if (roll < 0.07) continue; // no stock at all
      const batches = roll > 0.8 ? 2 : 1;
      for (let b = 0; b < batches; b += 1) {
        const r = rand();
        const days =
          r < 0.04 ? -int(5, 60) : r < 0.08 ? int(1, 7) : r < 0.16 ? int(8, 30) : int(60, 720);
        const low = rand() < 0.12;
        const packs = low ? int(1, 2) : int(5, 40);
        await openingStockInto(
          batch,
          ctx,
          {
            productId: id,
            batchNo: medicine ? `B${int(1000, 9999)}` : null,
            expiryDate: p.track_expiry ? endOfMonth(addDays(today, days)) : null,
            qty:
              packs * p.units_per_pack + (p.units_per_pack > 1 ? int(0, p.units_per_pack - 1) : 0),
            purchasePricePerPack: cost,
            mrpPerPack: p.mrp_per_pack,
          },
          { id, track_expiry: p.track_expiry ? 1 : 0, units_per_pack: p.units_per_pack },
        );
      }
    }
    await batch.commit();
  }

  // Customers: about 40% owe money, a few are VIP.
  const batch = new SyncBatch(ctx);
  for (let i = 0; i < 100; i += 1) {
    const due = rand() < 0.4 ? int(1, 60) * 5000 : 0;
    createCustomerInto(
      batch,
      ctx,
      {
        name: `${pick(FIRST)} ${pick(LAST)}`,
        phone: `017${String(10000000 + i * 104729).slice(0, 8)}`,
        village: pick(VILLAGES),
        address: null,
        father_or_ref: rand() < 0.5 ? `${pick(FIRST)} ${pick(LAST)}ের ছেলে` : null,
        credit_limit: rand() < 0.3 ? int(1, 5) * 100000 : null,
        note: null,
        is_vip: rand() < 0.08,
      },
      due,
    );
  }
  await batch.commit();

  return {
    companies: PHARMA.length + FMCG.length,
    srs,
    products: products.length,
    customers: 100,
  };
}

/**
 * About two months of counter sales on top of the demo shop: mostly cash to walk-in customers,
 * some on credit, and a few dues paid back later. Returns how many sales were saved.
 */
export async function seedSales(
  ctx: RepoCtx,
  deviceCode: string,
  today: Ymd,
  days = 60,
): Promise<number> {
  const rand = rng(777);
  const int = (min: number, max: number) => min + Math.floor(rand() * (max - min + 1));
  const pick = <T>(list: readonly T[]): T => list[Math.floor(rand() * list.length)] as T;
  const products = [
    ...(await listProducts(ctx.db, { kind: 'medicine', today })),
    ...(await listProducts(ctx.db, { kind: 'variety', today })),
  ].filter((p) => p.stock_qty > 0);
  const customers = await listCustomers(ctx.db);
  if (products.length === 0) return 0;

  let saved = 0;
  for (let back = days; back >= 0; back -= 1) {
    const day = addDays(today, -back);
    const count = int(4, 8);
    for (let n = 0; n < count; n += 1) {
      // 09:00–21:00 Dhaka time on that day.
      // Never later than the present moment.
      const at = new Date(
        Math.min(Date.parse(`${day}T03:00:00Z`) + int(0, 12 * 60) * 60_000, ctx.now().getTime()),
      );
      const dayCtx: RepoCtx = { ...ctx, now: () => at };
      const lines = Array.from({ length: int(1, 4) }, () => {
        const p = pick(products);
        const packs = p.units_per_pack > 1 && rand() < 0.6;
        return { productId: p.id, qty: packs ? p.units_per_pack * int(1, 2) : int(1, 6) };
      }).filter((l, i, all) => all.findIndex((x) => x.productId === l.productId) === i);
      const onCredit = customers.length > 0 && rand() < 0.2;
      const customer = onCredit || rand() < 0.15 ? pick(customers) : null;
      try {
        const sale = await createSale(
          dayCtx,
          deviceCode,
          {
            customerId: customer?.id ?? null,
            lines,
            discount: rand() < 0.1 ? int(1, 5) * 500 : 0,
            paid: onCredit ? int(0, 2) * 5000 : 100_000_000,
            paymentMethod: rand() < 0.8 ? 'cash' : pick(['bkash', 'nagad'] as const),
            roundToTaka: true,
          },
          day,
        );
        saved += 1;
        // Some credit customers come back a few days later and pay part of it.
        if (sale.due > 0 && customer && back > 5 && rand() < 0.4) {
          const later = new Date(at.getTime() + int(1, 5) * 86_400_000);
          await receivePayment(
            { ...ctx, now: () => later },
            {
              customerId: customer.id,
              amount: Math.max(100, Math.round(sale.due / 200) * 100),
              method: 'cash',
            },
            addDays(day, 5),
          );
        }
      } catch {
        // Out of stock or expired on that day: the shop simply did not make that sale.
      }
    }
  }
  return saved;
}

/** Fills "কী কাজে লাগে" on demo medicines that do not have it yet. Returns how many were filled. */
export async function fillDemoUses(ctx: RepoCtx): Promise<number> {
  const rows = await ctx.db.query<{ id: string; generic_name: string; search_text: string }>(
    `SELECT id, generic_name, search_text FROM products
     WHERE deleted = 0 AND kind = 'medicine' AND generic_name IS NOT NULL
       AND (indication IS NULL OR indication = '')`,
  );
  const batch = new SyncBatch(ctx);
  let filled = 0;
  for (const r of rows) {
    const use = USES[r.generic_name];
    if (!use) continue;
    batch.update('products', r.id, {
      indication: use,
      search_text: buildSearchText(r.search_text, use),
    });
    filled += 1;
  }
  await batch.commit();
  return filled;
}
