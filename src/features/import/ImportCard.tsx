import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { FileUp } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useApp } from '@/app/appContext';
import { useSettings } from '@/app/settingsContext';
import { useSave } from '@/app/useSave';
import { Button } from '@/components/ui/button';
import { FormActions, FormDialog } from '@/components/ui/dialog';
import { importCustomers, importProducts, missingCompanies } from '@/db/repos/importRepo';
import { parseCsv } from '@/domain/csv';
import { withDigits } from '@/domain/digits';
import {
  type ParsedCustomer,
  type ParsedProduct,
  parseCustomerRows,
  parseProductRows,
  type ParseResult,
} from '@/domain/importRows';

type Kind = 'products' | 'customers';
interface Loaded {
  kind: Kind;
  file: string;
  result: ParseResult<ParsedProduct | ParsedCustomer>;
  /** Companies the import would create. */
  newCompanies: string[];
}

function Preview({ loaded, onClose }: { loaded: Loaded; onClose: () => void }) {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { settings } = useSettings();
  const { save, saving } = useSave();
  const { result, kind } = loaded;
  const num = (n: number) => withDigits(String(n), settings.digits);

  const run = async () => {
    let message = '';
    const ok = await save(async () => {
      if (kind === 'products') {
        const done = await importProducts(ctx, result.rows as ParsedProduct[]);
        message = t('import.doneProducts', {
          count: num(done.created),
          skipped: num(done.duplicates.length),
        });
      } else {
        const done = await importCustomers(ctx, result.rows as ParsedCustomer[]);
        message = t('import.doneCustomers', { count: num(done) });
      }
    }, 'import.done');
    if (ok) {
      toast.success(message);
      onClose();
    }
  };

  return (
    <div>
      <p className="text-sm break-all text-muted">{loaded.file}</p>
      <dl className="mt-3 grid grid-cols-3 gap-px overflow-hidden rounded-lg border border-line bg-line text-center">
        {(
          [
            ['import.total', result.total, ''],
            ['import.ready', result.rows.length, 'text-success'],
            [
              'import.bad',
              new Set(result.errors.map((e) => e.line)).size,
              result.errors.length ? 'text-danger' : '',
            ],
          ] as [string, number, string][]
        ).map(([label, value, tone]) => (
          <div key={label} className="bg-surface px-3 py-3">
            <dt className="text-sm text-muted">{t(label)}</dt>
            <dd className={`text-2xl font-semibold ${tone}`}>{num(value)}</dd>
          </div>
        ))}
      </dl>

      {loaded.newCompanies.length > 0 && (
        <p className="mt-3 rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-warning">
          {t('import.newCompanies', { names: loaded.newCompanies.join(', ') })}
        </p>
      )}
      {result.unknownHeaders.length > 0 && (
        <p className="mt-3 text-sm text-muted">
          {t('import.unknown', { names: result.unknownHeaders.join(', ') })}
        </p>
      )}
      {result.errors.length > 0 && (
        <div className="mt-3">
          <p className="font-medium text-danger">{t('import.errorsTitle')}</p>
          <ul className="mt-1 max-h-48 overflow-y-auto rounded-lg border border-line text-sm">
            {result.errors.map((e, i) => (
              <li key={i} className="border-b border-line px-3 py-1.5 last:border-b-0">
                {t('import.line', { line: num(e.line) })} ·{' '}
                <span className="text-muted">{e.column}</span> · {t(`import.error.${e.key}`)}
              </li>
            ))}
          </ul>
        </div>
      )}
      {result.rows.length > 0 && (
        <div className="mt-3">
          <p className="font-medium">{t('import.sample')}</p>
          <ul className="mt-1 max-h-40 overflow-y-auto rounded-lg border border-line text-sm">
            {result.rows.slice(0, 20).map((r) => (
              <li key={r.line} className="border-b border-line px-3 py-1.5 last:border-b-0">
                {r.name}
                {'strength' in r && r.strength && (
                  <span className="ml-2 text-muted">{r.strength}</span>
                )}
                {'company' in r && r.company && (
                  <span className="ml-2 text-muted">· {r.company}</span>
                )}
                {'phone' in r && r.phone && (
                  <span className="ml-2 text-muted">{withDigits(r.phone, settings.digits)}</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      <FormActions>
        <Button variant="outline" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button disabled={saving || result.rows.length === 0} onClick={() => void run()}>
          {t('import.run', { count: num(result.rows.length) })}
        </Button>
      </FormActions>
    </div>
  );
}

/** Settings → ইমপোর্ট: bring products or customers in from a CSV file, with a check first. */
export function ImportCard() {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  const choose = async (kind: Kind) => {
    const file = await open({
      multiple: false,
      filters: [{ name: 'CSV', extensions: ['csv', 'txt'] }],
    });
    if (typeof file !== 'string') return;
    try {
      const table = parseCsv(await invoke<string>('read_text_file', { path: file }));
      const result = kind === 'products' ? parseProductRows(table) : parseCustomerRows(table);
      const newCompanies =
        kind === 'products' ? await missingCompanies(ctx, result.rows as ParsedProduct[]) : [];
      setLoaded({ kind, file, result, newCompanies });
    } catch (e) {
      console.error(e);
      toast.error(t('import.readFailed'));
    }
  };

  return (
    <section className="rounded-xl border border-line bg-surface p-6 shadow-card">
      <h2 className="text-lg font-semibold">{t('term.import')}</h2>
      <p className="text-sm text-muted">{t('import.help')}</p>
      <div className="mt-4 flex flex-wrap gap-3">
        <Button variant="outline" onClick={() => void choose('products')}>
          <FileUp className="size-5" aria-hidden />
          {t('import.products')}
        </Button>
        <Button variant="outline" onClick={() => void choose('customers')}>
          <FileUp className="size-5" aria-hidden />
          {t('import.customers')}
        </Button>
      </div>
      <FormDialog
        open={!!loaded}
        onOpenChange={(o) => !o && setLoaded(null)}
        title={t(loaded?.kind === 'customers' ? 'import.customers' : 'import.products')}
        wide
      >
        {loaded && <Preview loaded={loaded} onClose={() => setLoaded(null)} />}
      </FormDialog>
    </section>
  );
}
