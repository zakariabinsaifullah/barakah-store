import { useQuery } from '@tanstack/react-query';
import { invoke } from '@tauri-apps/api/core';
import { save as saveDialog } from '@tauri-apps/plugin-dialog';
import { BarChart3, FileDown, Printer } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useApp } from '@/app/appContext';
import { PrintJob } from '@/app/print';
import { useSettings } from '@/app/settingsContext';
import { useShop } from '@/app/useShopData';
import { EmptyState } from '@/components/EmptyState';
import { PageHeader } from '@/components/PageHeader';
import { Button } from '@/components/ui/button';
import { DatePicker } from '@/components/ui/date-picker';
import { Select } from '@/components/ui/select';
import { APP_FILE_PREFIX } from '@/config/app';
import { toCsv } from '@/domain/csv';
import { addDays, formatDate, todayDhaka } from '@/domain/dates';
import { withDigits } from '@/domain/digits';
import { formatTaka } from '@/domain/money';
import { formatQty } from '@/domain/qty';
import { cn } from '@/lib/cn';
import { type Fmt, REPORTS } from './reportDefs';

type Quick = 'today' | 'week' | 'month' | 'thisMonth' | 'thisYear';
const QUICK: [Quick, string][] = [
  ['today', 'sales.rangeToday'],
  ['week', 'sales.rangeWeek'],
  ['month', 'sales.rangeMonth'],
  ['thisMonth', 'reports.thisMonth'],
  ['thisYear', 'reports.thisYear'],
];

export function ReportsPage() {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { settings } = useSettings();
  const shop = useShop();
  const today = todayDhaka();
  const [id, setId] = useState(REPORTS[0]?.id ?? '');
  const [from, setFrom] = useState(addDays(today, -29));
  const [to, setTo] = useState(today);
  const [mode, setMode] = useState('day');
  const [printing, setPrinting] = useState(false);
  const report = REPORTS.find((r) => r.id === id) ?? REPORTS[0];

  const fmt: Fmt = useMemo(() => {
    const d = settings.digits;
    const unit = (u: string | null) => (u ? t(`units.${u}`, { defaultValue: u }) : '');
    return {
      t,
      money: (p) => formatTaka(p, d),
      qty: (q, u) =>
        formatQty(
          q,
          {
            unitsPerPack: u.units_per_pack,
            baseLabel: unit(u.base_unit),
            packLabel: unit(u.pack_unit),
          },
          d,
        ),
      date: (ymd) => formatDate(ymd, settings.language, d),
      num: (n) => withDigits(String(n), d),
      text: (s) => withDigits(s, d),
    };
  }, [settings.digits, settings.language, t]);

  const reportMode = report?.modes ? mode : '';
  const { data: rows = [], isFetching } = useQuery({
    queryKey: ['report', id, report?.range ? from : '', report?.range ? to : '', reportMode, today],
    queryFn: () => (report ? report.load(ctx.db, { from, to }, today, reportMode) : []),
    enabled: !!report && from <= to,
  });
  if (!report) return null;

  const hasTotals = report.columns.some((c) => c.total);
  const quick = (q: Quick) => {
    setTo(today);
    setFrom(
      q === 'today'
        ? today
        : q === 'week'
          ? addDays(today, -6)
          : q === 'month'
            ? addDays(today, -29)
            : q === 'thisMonth'
              ? `${today.slice(0, 8)}01`
              : `${today.slice(0, 4)}-01-01`,
    );
  };
  /** The report as plain text cells: heading row, data rows, totals row. */
  const matrix = () => [
    report.columns.map((c) => t(c.header)),
    ...rows.map((r) => report.columns.map((c) => c.cell(r, fmt))),
    ...(hasTotals && rows.length > 0
      ? [report.columns.map((c) => c.total?.(rows, fmt) ?? '')]
      : []),
  ];
  const period = report.range ? `${fmt.date(from)} — ${fmt.date(to)}` : fmt.date(today);

  const exportCsv = async () => {
    const dest = await saveDialog({
      defaultPath: `${APP_FILE_PREFIX}_${report.id}_${report.range ? `${from}_${to}` : today}.csv`,
      filters: [{ name: 'CSV', extensions: ['csv'] }],
    });
    if (!dest) return;
    try {
      await invoke('write_text_file', { path: dest, contents: toCsv(matrix()) });
      toast.success(t('reports.exported'));
    } catch (e) {
      console.error(e);
      toast.error(t('common.saveFailed'));
    }
  };

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title={t('term.report')}
        actions={
          <>
            <Button variant="outline" disabled={rows.length === 0} onClick={() => void exportCsv()}>
              <FileDown className="size-5" aria-hidden />
              {t('reports.csv')}
            </Button>
            <Button disabled={rows.length === 0} onClick={() => setPrinting(true)}>
              <Printer className="size-5" aria-hidden />
              {t('common.print')}
            </Button>
          </>
        }
      />
      <div className="grid min-h-0 flex-1 grid-cols-[16rem_minmax(0,1fr)] gap-4">
        <div
          role="tablist"
          aria-orientation="vertical"
          className="overflow-y-auto rounded-xl border border-line bg-surface p-2 shadow-card"
        >
          {REPORTS.map((r) => (
            <button
              key={r.id}
              type="button"
              role="tab"
              aria-selected={r.id === report.id}
              onClick={() => setId(r.id)}
              className={cn(
                'mb-1 flex min-h-11 w-full items-center rounded-lg px-3 py-2 text-left transition-colors',
                r.id === report.id ? 'bg-primary font-medium text-primary-fg' : 'hover:bg-raised',
              )}
            >
              {t(r.title)}
            </button>
          ))}
        </div>

        <section className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-line bg-surface shadow-card">
          <div className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3">
            <h2 className="mr-auto text-lg font-semibold">{t(report.title)}</h2>
            {report.modes && (
              <Select
                value={mode}
                onChange={(e) => setMode(e.target.value)}
                aria-label={t('reports.groupBy')}
              >
                {report.modes.map(([value, label]) => (
                  <option key={value} value={value}>
                    {t(label)}
                  </option>
                ))}
              </Select>
            )}
            {report.range ? (
              <>
                {QUICK.map(([q, label]) => (
                  <Button key={q} variant="outline" onClick={() => quick(q)}>
                    {t(label)}
                  </Button>
                ))}
                <DatePicker
                  value={from}
                  max={to}
                  onChange={(d) => d && setFrom(d)}
                  aria-label={t('reports.from')}
                  className="w-48"
                />
                <span className="text-muted">—</span>
                <DatePicker
                  value={to}
                  min={from}
                  max={today}
                  onChange={(d) => d && setTo(d)}
                  aria-label={t('reports.to')}
                  className="w-48"
                />
              </>
            ) : (
              <span className="text-muted">{t('reports.asOfNow')}</span>
            )}
          </div>
          <div className="min-h-0 flex-1 overflow-auto">
            {rows.length === 0 ? (
              !isFetching && (
                <EmptyState
                  icon={BarChart3}
                  title={t('reports.empty')}
                  help={t('reports.emptyHelp')}
                />
              )
            ) : (
              <table className="w-full">
                <thead className="sticky top-0 bg-raised">
                  <tr>
                    {report.columns.map((c) => (
                      <th
                        key={c.header}
                        className={cn(
                          'px-4 py-2.5 text-sm font-medium text-muted first:pl-5 last:pr-5',
                          c.align === 'right' ? 'text-right' : 'text-left',
                        )}
                      >
                        {t(c.header)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={i} className="border-t border-line">
                      {report.columns.map((c) => (
                        <td
                          key={c.header}
                          className={cn(
                            'px-4 py-2 first:pl-5 last:pr-5',
                            c.align === 'right' && 'text-right tabular-nums',
                          )}
                        >
                          {c.cell(r, fmt)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
                {hasTotals && (
                  <tfoot className="sticky bottom-0 bg-raised font-semibold">
                    <tr>
                      {report.columns.map((c) => (
                        <td
                          key={c.header}
                          className={cn(
                            'border-t border-line-strong px-4 py-2.5 first:pl-5 last:pr-5',
                            c.align === 'right' && 'text-right tabular-nums',
                          )}
                        >
                          {c.total?.(rows, fmt) ?? ''}
                        </td>
                      ))}
                    </tr>
                  </tfoot>
                )}
              </table>
            )}
          </div>
        </section>
      </div>

      {printing && (
        <PrintJob size="a4" ready onDone={() => setPrinting(false)}>
          <div style={{ fontSize: '10pt' }}>
            <div style={{ fontSize: '1.4em', fontWeight: 700 }}>{shop.name}</div>
            <div style={{ fontSize: '1.15em', fontWeight: 600 }}>{t(report.title)}</div>
            <div style={{ marginBottom: 8 }}>{period}</div>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <tbody>
                {matrix().map((cells, r, all) => (
                  <tr
                    key={r}
                    style={{
                      fontWeight: r === 0 || (hasTotals && r === all.length - 1) ? 700 : 400,
                      borderTop: '1px solid #999',
                      borderBottom: r === 0 ? '1px solid #000' : undefined,
                    }}
                  >
                    {cells.map((cell, c) => (
                      <td
                        key={c}
                        style={{
                          padding: '3px 6px',
                          textAlign: report.columns[c]?.align ?? 'left',
                        }}
                      >
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </PrintJob>
      )}
    </div>
  );
}
