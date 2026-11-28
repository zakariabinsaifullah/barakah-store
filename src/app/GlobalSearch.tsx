import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Building2, Pill, Receipt, Search, ShoppingBasket, User } from 'lucide-react';
import { Dialog } from 'radix-ui';
import { type ReactNode, useDeferredValue, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { DateText, MoneyText, QtyText } from '@/components/values';
import { listCompanies } from '@/db/repos/companiesRepo';
import { listCustomers } from '@/db/repos/customersRepo';
import { searchProducts } from '@/db/repos/productsRepo';
import { listSales } from '@/db/repos/salesRepo';
import { dhakaDateOf } from '@/domain/dates';
import { soundKeys, soundText } from '@/domain/phonetic';
import { normaliseSearch } from '@/domain/search';
import { cn } from '@/lib/cn';
import { useApp } from './appContext';

interface Hit {
  key: string;
  to: string;
  icon: typeof Search;
  title: ReactNode;
  sub?: ReactNode;
  right?: ReactNode;
}
interface Section {
  label: string;
  hits: Hit[];
}

/** Everything the shop looks up, in one query: products, customers, companies, sale memos. */
function useResults(term: string): Section[] {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { data } = useQuery({
    queryKey: ['global-search', term],
    enabled: term.trim().length > 0,
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const [products, customers, companies, sales] = await Promise.all([
        searchProducts(ctx.db, term, 6),
        listCustomers(ctx.db, { search: term }),
        listCompanies(ctx.db, { search: term, includeMfs: true }),
        listSales(ctx.db, { search: term, limit: 4 }),
      ]);
      // People whose own name matches come before those found by village or father's name.
      const key = soundKeys(term).join(' ');
      const plain = normaliseSearch(term);
      const byName = (name: string) =>
        normaliseSearch(name).includes(plain) ||
        (key.length > 1 && soundText(name).includes(` ${key}`))
          ? 0
          : 1;
      const ranked = [...customers].sort((a, b) => byName(a.name) - byName(b.name));
      return { products, customers: ranked.slice(0, 5), companies: companies.slice(0, 4), sales };
    },
  });
  if (!data || !term.trim()) return [];
  const sections: Section[] = [
    {
      label: t('search.products'),
      hits: data.products.map((p) => ({
        key: `p-${p.id}`,
        to: `/${p.kind}/${p.id}`,
        icon: p.kind === 'medicine' ? Pill : ShoppingBasket,
        title: (
          <>
            {p.name}
            {p.strength && <span className="ml-2 font-normal text-muted">{p.strength}</span>}
          </>
        ),
        sub: p.company_name,
        right: (
          <QtyText
            qty={p.stock_qty}
            unitsPerPack={p.units_per_pack}
            baseUnit={p.base_unit}
            packUnit={p.pack_unit}
            className={p.stock_qty <= 0 ? 'text-danger' : 'text-muted'}
          />
        ),
      })),
    },
    {
      label: t('search.customers'),
      hits: data.customers.map((c) => ({
        key: `c-${c.id}`,
        to: `/customers/${c.id}`,
        icon: User,
        title: c.name,
        sub: [c.phone, c.village, c.father_or_ref].filter(Boolean).join(' · '),
        right:
          c.balance > 0 ? (
            <span className="text-danger">
              {t('term.due')} <MoneyText paisa={c.balance} className="font-semibold" />
            </span>
          ) : null,
      })),
    },
    {
      label: t('search.companies'),
      hits: data.companies.map((c) => ({
        key: `m-${c.id}`,
        to: `/companies/${c.id}`,
        icon: Building2,
        title: c.name,
        sub: c.sr_names?.split('\n').join(', '),
        right: c.balance > 0 ? <MoneyText paisa={c.balance} className="text-muted" /> : null,
      })),
    },
    {
      label: t('search.sales'),
      hits: data.sales.map((s) => ({
        key: `s-${s.id}`,
        to: `/sales/${s.id}`,
        icon: Receipt,
        title: s.invoice_no,
        sub: (
          <>
            <DateText date={dhakaDateOf(s.sold_at)} />
            {s.customer_name && ` · ${s.customer_name}`}
          </>
        ),
        right: <MoneyText paisa={s.total} className="text-muted" />,
      })),
    },
  ];
  return sections.filter((s) => s.hits.length > 0);
}

function Results({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [text, setText] = useState('');
  const [active, setActive] = useState(0);
  const term = useDeferredValue(text);
  const sections = useResults(term);
  const hits = sections.flatMap((s) => s.hits);
  const list = useRef<HTMLDivElement>(null);
  const at = Math.min(active, Math.max(hits.length - 1, 0));

  // Keep the highlighted row in view while moving with the arrow keys.
  useEffect(() => {
    list.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [at]);

  const go = (hit: Hit | undefined) => {
    if (!hit) return;
    onClose();
    navigate(hit.to);
  };

  return (
    <>
      <div className="flex items-center gap-3 border-b border-line px-5">
        <Search className="size-5 shrink-0 text-subtle" aria-hidden />
        <input
          autoFocus
          type="text"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              const step = e.key === 'ArrowDown' ? 1 : -1;
              setActive((at + step + hits.length) % Math.max(hits.length, 1));
            } else if (e.key === 'Enter') {
              e.preventDefault();
              go(hits[at]);
            }
          }}
          placeholder={t('search.placeholder')}
          aria-label={t('search.placeholder')}
          autoComplete="off"
          spellCheck={false}
          className="h-14 min-w-0 flex-1 bg-transparent text-lg outline-none! placeholder:text-subtle"
        />
        <kbd className="rounded border border-line bg-raised px-1.5 py-0.5 text-xs text-muted">
          Esc
        </kbd>
      </div>
      <div ref={list} className="max-h-[60vh] overflow-y-auto py-2">
        {!text.trim() ? (
          <p className="px-5 py-8 text-center text-muted">{t('search.hint')}</p>
        ) : hits.length === 0 ? (
          <p className="px-5 py-8 text-center text-muted">{t('common.nothingFound')}</p>
        ) : (
          sections.map((section) => (
            <section key={section.label}>
              <h3 className="px-5 pt-2 pb-1 text-xs font-semibold tracking-wide text-subtle uppercase">
                {section.label}
              </h3>
              {section.hits.map((hit) => {
                const on = hits[at]?.key === hit.key;
                return (
                  <button
                    key={hit.key}
                    type="button"
                    data-active={on}
                    onClick={() => go(hit)}
                    onMouseMove={() => setActive(hits.findIndex((h) => h.key === hit.key))}
                    className={cn(
                      'flex w-full items-center gap-3 px-5 py-2 text-left',
                      on && 'bg-selected',
                    )}
                  >
                    <span
                      className={cn(
                        'flex size-9 shrink-0 items-center justify-center rounded-lg',
                        on ? 'bg-primary text-primary-fg' : 'bg-raised text-muted',
                      )}
                    >
                      <hit.icon className="size-4.5" aria-hidden />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{hit.title}</span>
                      {hit.sub && (
                        <span className="block truncate text-sm text-muted">{hit.sub}</span>
                      )}
                    </span>
                    {hit.right && <span className="shrink-0 text-sm">{hit.right}</span>}
                  </button>
                );
              })}
            </section>
          ))
        )}
      </div>
      <p className="border-t border-line px-5 py-2 text-xs text-subtle">{t('search.keys')}</p>
    </>
  );
}

/** Search box in the top bar: opens a popup that searches the whole shop. Ctrl+K from anywhere. */
export function GlobalSearch() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger className="flex h-9 w-64 shrink-0 items-center gap-2.5 rounded-lg border border-line-strong bg-raised px-3 text-left text-subtle transition-colors hover:border-accent hover:text-muted">
        <Search className="size-4.5 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1 truncate">{t('search.open')}</span>
        <kbd className="rounded border border-line bg-surface px-1.5 text-xs text-muted">
          Ctrl K
        </kbd>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="popup-fade fixed inset-0 z-50 bg-black/40" />
        <Dialog.Content
          aria-describedby={undefined}
          className="popup-rise fixed top-[12vh] left-1/2 z-50 w-[min(44rem,92vw)] -translate-x-1/2 overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl"
        >
          <Dialog.Title className="sr-only">{t('search.open')}</Dialog.Title>
          {/* Mounted only while open, so every opening starts empty. */}
          <Results onClose={() => setOpen(false)} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
