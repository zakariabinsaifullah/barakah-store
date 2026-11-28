/** What "অ্যাপ রিসেট" is about to erase, so the owner sees it before agreeing. */
import type { Db } from '../client';

export interface DataCounts {
  products: number;
  customers: number;
  companies: number;
  sales: number;
  purchases: number;
  /** Mobile-banking and Flexiload entries together. */
  serviceEntries: number;
}

export async function dataCounts(db: Db): Promise<DataCounts> {
  const one = async (sql: string) => (await db.query<{ n: number }>(sql))[0]?.n ?? 0;
  return {
    products: await one('SELECT COUNT(*) AS n FROM products WHERE deleted = 0'),
    customers: await one('SELECT COUNT(*) AS n FROM customers WHERE deleted = 0'),
    companies: await one('SELECT COUNT(*) AS n FROM companies WHERE deleted = 0'),
    sales: await one('SELECT COUNT(*) AS n FROM sales WHERE deleted = 0'),
    purchases: await one('SELECT COUNT(*) AS n FROM purchases WHERE deleted = 0'),
    serviceEntries:
      (await one('SELECT COUNT(*) AS n FROM mfs_transactions WHERE deleted = 0')) +
      (await one('SELECT COUNT(*) AS n FROM recharge_transactions WHERE deleted = 0')),
  };
}
