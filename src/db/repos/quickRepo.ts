/**
 * The POS quick buttons (PLAN §21.1): the products sold most often, plus the owner's own
 * choices. The choices are kept per computer in app_settings; they are not synced.
 */
import type { Db } from '@/db/client';
import type { Ymd } from '@/domain/dates';
import { dayStart } from './cashRepo';
import { getProductsByIds, type ProductListRow } from './productsRepo';
import { getAllSettings, setSettings } from './settingsRepo';

/** How many buttons the row holds (Alt+1 … Alt+9, Alt+0). */
export const QUICK_LIMIT = 10;

export interface QuickChoices {
  /** Always shown, first, in this order. */
  pinned: string[];
  /** Taken off the row by the owner; never added back automatically. */
  hidden: string[];
}

const ids = (raw: string | undefined): string[] => {
  try {
    const list: unknown = JSON.parse(raw || '[]');
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
};

export async function getQuickChoices(db: Db): Promise<QuickChoices> {
  const raw = await getAllSettings(db);
  return { pinned: ids(raw.pos_quick_pinned), hidden: ids(raw.pos_quick_hidden) };
}

export async function setQuickChoices(db: Db, choices: QuickChoices): Promise<void> {
  await setSettings(db, {
    pos_quick_pinned: JSON.stringify(choices.pinned),
    pos_quick_hidden: JSON.stringify(choices.hidden),
  });
}

/**
 * The products for the buttons: the pinned ones first, then those that were on the most
 * memos since `since`, without the hidden ones. Inactive and deleted products are left out.
 */
export async function listQuickProducts(
  db: Db,
  opts: QuickChoices & { since: Ymd; limit?: number },
): Promise<ProductListRow[]> {
  const limit = opts.limit ?? QUICK_LIMIT;
  const top = await db.query<{ product_id: string }>(
    `SELECT i.product_id, COUNT(DISTINCT i.sale_id) AS memos
     FROM sale_items i JOIN sales s ON s.id = i.sale_id
     WHERE i.deleted = 0 AND s.deleted = 0 AND s.status = 'completed' AND s.sold_at >= ?
     GROUP BY i.product_id ORDER BY memos DESC, i.product_id LIMIT 60`,
    [dayStart(opts.since)],
  );
  const hidden = new Set(opts.hidden);
  const wanted = [
    ...opts.pinned,
    ...top.map((t) => t.product_id).filter((id) => !hidden.has(id) && !opts.pinned.includes(id)),
  ];
  // A few more than needed are fetched: some may be inactive or deleted by now.
  const rows = await getProductsByIds(db, wanted.slice(0, limit * 2));
  const byId = new Map(rows.filter((p) => p.is_active).map((p) => [p.id, p]));
  return wanted.flatMap((id) => byId.get(id) ?? []).slice(0, limit);
}
