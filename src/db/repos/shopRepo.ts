/** The shop's own details (one synced row, id "shop"): used on memos and reminders. */
import type { Db } from '@/db/client';
import type { ShopProfileRow } from '@/db/schema';
import { type RepoCtx, SyncBatch } from './base';
import { RepoError } from './errors';

export interface ShopInput {
  name: string;
  owner_name: string | null;
  phone: string | null;
  address: string | null;
  drug_license_no: string | null;
  trade_license_no: string | null;
  memo_footer: string | null;
}

export async function getShop(db: Db): Promise<ShopProfileRow | null> {
  const rows = await db.query<ShopProfileRow>(
    "SELECT * FROM shop_profile WHERE id = 'shop' AND deleted = 0",
  );
  return rows[0] ?? null;
}

export async function saveShop(ctx: RepoCtx, input: ShopInput): Promise<void> {
  const name = input.name.trim();
  if (!name) throw new RepoError('required');
  const text = (v: string | null) => v?.trim() || null;
  const data = {
    name,
    owner_name: text(input.owner_name),
    phone: text(input.phone),
    address: text(input.address),
    drug_license_no: text(input.drug_license_no),
    trade_license_no: text(input.trade_license_no),
    memo_footer: text(input.memo_footer),
  };
  const exists = await ctx.db.query<{ id: string }>(
    "SELECT id FROM shop_profile WHERE id = 'shop'",
  );
  const batch = new SyncBatch(ctx);
  if (exists.length > 0) batch.update('shop_profile', 'shop', data);
  else batch.insert('shop_profile', { id: 'shop', ...data });
  await batch.commit();
}
