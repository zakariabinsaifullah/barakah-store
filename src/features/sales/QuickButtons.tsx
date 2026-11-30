import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Pin, Plus, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useApp } from '@/app/appContext';
import { useSettings } from '@/app/settingsContext';
import { SearchBox } from '@/components/SearchBox';
import { Button } from '@/components/ui/button';
import { FormActions, FormDialog } from '@/components/ui/dialog';
import { type ProductListRow, searchProducts } from '@/db/repos/productsRepo';
import {
  getQuickChoices,
  listQuickProducts,
  QUICK_LIMIT,
  setQuickChoices,
} from '@/db/repos/quickRepo';
import { addDays, todayDhaka } from '@/domain/dates';
import { withDigits } from '@/domain/digits';
import { isDialogOpen } from '@/lib/dom';

const useQuick = () => {
  const { ctx } = useApp();
  const today = todayDhaka();
  return useQuery({
    queryKey: ['pos-quick', today],
    queryFn: async () => {
      const choices = await getQuickChoices(ctx.db);
      const products = await listQuickProducts(ctx.db, { ...choices, since: addDays(today, -30) });
      return { choices, products };
    },
  });
};

const label = (p: ProductListRow) => [p.name, p.strength].filter(Boolean).join(' ');

/**
 * The products sold most often, one click (or Alt+1 … Alt+9, Alt+0) away. The row fills
 * itself from the last 30 days of memos; the owner can pin and remove products.
 */
export function QuickButtons({ onPick }: { onPick: (product: ProductListRow) => void }) {
  const { t } = useTranslation();
  const { settings } = useSettings();
  const { data } = useQuick();
  const [editing, setEditing] = useState(false);
  const products = data?.products ?? [];

  // Alt + a digit adds that button's product (1 is the first, 0 the tenth).
  const latest = useRef({ products, onPick });
  latest.current = { products, onPick };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.repeat || isDialogOpen()) return;
      const m = /^Digit(\d)$/.exec(e.code);
      if (!m) return;
      const product = latest.current.products[(Number(m[1]) + 9) % 10];
      if (!product) return;
      e.preventDefault();
      latest.current.onPick(product);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      {products.map((p, i) => (
        <button
          key={p.id}
          type="button"
          onClick={() => onPick(p)}
          title={`${label(p)} · Alt+${(i + 1) % 10}`}
          className="flex h-9 max-w-52 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-2.5 text-sm hover:bg-raised"
        >
          <span className="rounded bg-raised px-1 text-xs text-muted tabular-nums">
            {withDigits(String((i + 1) % 10), settings.digits)}
          </span>
          <span className="truncate">{label(p)}</span>
        </button>
      ))}
      <button
        type="button"
        onClick={() => setEditing(true)}
        title={t('quick.edit')}
        aria-label={t('quick.edit')}
        className="flex h-9 items-center gap-1.5 rounded-lg px-2 text-sm text-muted hover:bg-raised hover:text-ink"
      >
        <Pencil className="size-4" aria-hidden />
        {products.length === 0 && t('quick.empty')}
      </button>
      <FormDialog
        open={editing}
        onOpenChange={setEditing}
        title={t('quick.edit')}
        description={t('quick.help', { count: withDigits(String(QUICK_LIMIT), settings.digits) })}
      >
        {editing && <QuickEditor onClose={() => setEditing(false)} />}
      </FormDialog>
    </div>
  );
}

function QuickEditor({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const queryClient = useQueryClient();
  const { data } = useQuick();
  const [search, setSearch] = useState('');
  const { data: found = [] } = useQuery({
    queryKey: ['pos-search', search],
    queryFn: () => searchProducts(ctx.db, search, 8),
    enabled: search.trim().length > 0,
  });
  if (!data) return null;
  const { choices, products } = data;

  const save = async (next: { pinned: string[]; hidden: string[] }) => {
    await setQuickChoices(ctx.db, next);
    await queryClient.invalidateQueries({ queryKey: ['pos-quick'] });
  };
  const pin = (id: string) =>
    save({
      pinned: [...choices.pinned.filter((x) => x !== id), id],
      hidden: choices.hidden.filter((x) => x !== id),
    });
  const unpin = (id: string) =>
    save({ pinned: choices.pinned.filter((x) => x !== id), hidden: choices.hidden });
  // Taken off the row; it does not come back by itself.
  const remove = (id: string) =>
    save({
      pinned: choices.pinned.filter((x) => x !== id),
      hidden: [...choices.hidden.filter((x) => x !== id), id],
    });

  return (
    <div>
      <ul className="divide-y divide-line rounded-lg border border-line">
        {products.length === 0 && <li className="px-3 py-3 text-muted">{t('quick.none')}</li>}
        {products.map((p) => {
          const pinned = choices.pinned.includes(p.id);
          return (
            <li key={p.id} className="flex items-center gap-2 px-3 py-2">
              <span className="min-w-0 flex-1 truncate">{label(p)}</span>
              <button
                type="button"
                onClick={() => void (pinned ? unpin(p.id) : pin(p.id))}
                title={t(pinned ? 'quick.unpin' : 'quick.pin')}
                aria-label={t(pinned ? 'quick.unpin' : 'quick.pin')}
                aria-pressed={pinned}
                className={
                  pinned
                    ? 'flex size-9 items-center justify-center rounded-lg bg-raised text-accent'
                    : 'flex size-9 items-center justify-center rounded-lg text-muted hover:bg-raised'
                }
              >
                <Pin className="size-4" aria-hidden />
              </button>
              <button
                type="button"
                onClick={() => void remove(p.id)}
                title={t('quick.remove')}
                aria-label={t('quick.remove')}
                className="flex size-9 items-center justify-center rounded-lg text-muted hover:bg-raised hover:text-danger"
              >
                <X className="size-4" aria-hidden />
              </button>
            </li>
          );
        })}
      </ul>

      <p className="mt-5 mb-2 text-sm font-medium text-muted">{t('quick.add')}</p>
      <SearchBox value={search} onChange={setSearch} placeholder={t('pos.searchPlaceholder')} />
      {search.trim() && (
        <ul className="mt-2 divide-y divide-line rounded-lg border border-line">
          {found.length === 0 && (
            <li className="px-3 py-3 text-muted">{t('common.nothingFound')}</li>
          )}
          {found.map((p) => (
            <li key={p.id} className="flex items-center gap-2 px-3 py-2">
              <span className="min-w-0 flex-1 truncate">{label(p)}</span>
              <Button
                variant="outline"
                disabled={choices.pinned.includes(p.id)}
                onClick={() => void pin(p.id)}
              >
                <Plus className="size-4" aria-hidden />
                {t('quick.pin')}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <FormActions>
        <Button onClick={onClose}>{t('common.close')}</Button>
      </FormActions>
    </div>
  );
}
