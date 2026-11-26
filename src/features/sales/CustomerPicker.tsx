import { useQuery } from '@tanstack/react-query';
import { Plus, Star, X } from 'lucide-react';
import { type RefObject, useDeferredValue, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useApp } from '@/app/appContext';
import { useSettings } from '@/app/settingsContext';
import { Button } from '@/components/ui/button';
import { MoneyText } from '@/components/values';
import { type CustomerListRow, getCustomer, listCustomers } from '@/db/repos/customersRepo';
import { withDigits } from '@/domain/digits';
import { cn } from '@/lib/cn';
import { CustomerFormDialog } from '../customers/CustomerForm';

interface Props {
  value: CustomerListRow | null;
  onChange: (customer: CustomerListRow | null) => void;
  inputRef?: RefObject<HTMLInputElement>;
}

/** Walk-in ("নগদ কাস্টমার") by default; search by name or mobile to pick a customer. */
export function CustomerPicker({ value, onChange, inputRef }: Props) {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { settings } = useSettings();
  const [search, setSearch] = useState('');
  const [active, setActive] = useState(0);
  const [adding, setAdding] = useState(false);
  const term = useDeferredValue(search);

  const { data: results = [] } = useQuery({
    queryKey: ['customers', 'pick', term],
    queryFn: async () => (await listCustomers(ctx.db, { search: term })).slice(0, 8),
    enabled: term.trim().length > 0,
  });

  const pick = (customer: CustomerListRow) => {
    onChange(customer);
    setSearch('');
    setActive(0);
  };

  if (value) {
    return (
      <div className="flex items-center gap-3 rounded-lg border border-line-strong bg-selected px-3 py-2">
        <div className="min-w-0 flex-1">
          <p className="font-medium">
            {value.name}
            {!!value.is_vip && (
              <Star className="ml-2 inline size-4 fill-accent text-accent" aria-hidden />
            )}
          </p>
          <p className="text-sm text-muted">
            {value.phone ? withDigits(value.phone, settings.digits) : (value.village ?? '')}
            {value.balance > 0 && (
              <span className="ml-2 text-danger">
                {t('term.due')} <MoneyText paisa={value.balance} />
              </span>
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={() => onChange(null)}
          aria-label={t('pos.clearCustomer')}
          title={t('pos.clearCustomer')}
          className="flex size-9 items-center justify-center rounded-lg text-muted hover:bg-raised hover:text-ink"
        >
          <X className="size-4" aria-hidden />
        </button>
      </div>
    );
  }

  return (
    <div className="relative">
      <div className="flex gap-2">
        <input
          ref={inputRef}
          type="text"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setActive((i) => Math.min(i + 1, results.length - 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((i) => Math.max(i - 1, 0));
            } else if (e.key === 'Enter' && results[active]) {
              e.preventDefault();
              pick(results[active]);
            } else if (e.key === 'Escape') {
              setSearch('');
            }
          }}
          placeholder={t('pos.customerPlaceholder')}
          aria-label={t('term.customer')}
          autoComplete="off"
          className="h-10 min-w-0 flex-1 rounded-lg border border-line-strong bg-surface px-3 placeholder:text-subtle"
        />
        <Button
          variant="outline"
          className="px-3"
          onClick={() => setAdding(true)}
          aria-label={t('customers.new')}
          title={t('customers.new')}
        >
          <Plus className="size-5" aria-hidden />
        </Button>
      </div>
      {search.trim() && (
        <ul className="absolute z-20 mt-1 max-h-72 w-full overflow-y-auto rounded-lg border border-line bg-surface shadow-xl">
          {results.length === 0 && (
            <li className="px-3 py-2 text-muted">{t('common.nothingFound')}</li>
          )}
          {results.map((c, i) => (
            <li key={c.id}>
              <button
                type="button"
                onMouseEnter={() => setActive(i)}
                onClick={() => pick(c)}
                className={cn(
                  'flex w-full items-center gap-3 px-3 py-2 text-left',
                  i === active && 'bg-selected',
                )}
              >
                <span className="min-w-0 flex-1">
                  <span className="font-medium">{c.name}</span>
                  <span className="ml-2 text-sm text-muted">
                    {[c.phone && withDigits(c.phone, settings.digits), c.village]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </span>
                {c.balance > 0 && <MoneyText paisa={c.balance} className="text-danger" />}
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-1 text-sm text-muted">{t('term.walkIn')}</p>
      <CustomerFormDialog
        open={adding}
        onOpenChange={setAdding}
        onSaved={(id) => {
          void getCustomer(ctx.db, id).then((c) => c && pick(c));
        }}
      />
    </div>
  );
}
