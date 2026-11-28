import { useQuery } from '@tanstack/react-query';
import { HandCoins, Pencil, Plus, Trash2, UserRound } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useApp } from '@/app/appContext';
import { useSettings } from '@/app/settingsContext';
import { useSave } from '@/app/useSave';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { EmptyState } from '@/components/EmptyState';
import { PageHeader } from '@/components/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { MoneyText } from '@/components/values';
import {
  companyGroupOf,
  getCompany,
  listSrs,
  parseVisitDays,
  removeSr,
  setCompanyActive,
} from '@/db/repos/companiesRepo';
import type { SrRow } from '@/db/schema';
import { WEEK_ORDER } from '@/domain/dates';
import { withDigits } from '@/domain/digits';
import { cn } from '@/lib/cn';
import { CompanyFormDialog } from './CompanyForm';
import { LedgerTab, OrderTab, PayCompanyDialog, PurchasesTab } from './CompanyTabs';
import { SrFormDialog } from './SrForm';
import { PhoneNumber } from '@/components/PhoneQr';
import { DeleteDialog } from '@/components/DeleteDialog';
import { deleteCompany } from '@/db/repos/deleteRepo';

type Tab = 'info' | 'purchases' | 'ledger' | 'order';
const TABS: [Tab, string][] = [
  ['info', 'companies.tabInfo'],
  ['purchases', 'companies.tabPurchases'],
  ['ledger', 'companies.tabLedger'],
  ['order', 'term.orderList'],
];

export function CompanyDetailPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { settings } = useSettings();
  const { save } = useSave();
  // Links such as the dashboard's "SR visiting today" open straight on a tab (?tab=order).
  const [params, setParams] = useSearchParams();
  const tab = (TABS.find(([key]) => key === params.get('tab'))?.[0] ?? 'info') as Tab;
  const [editing, setEditing] = useState(false);
  const [paying, setPaying] = useState(false);
  const [confirmActive, setConfirmActive] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const navigate = useNavigate();
  const [srForm, setSrForm] = useState<{ open: boolean; sr?: SrRow }>({ open: false });
  const [srToRemove, setSrToRemove] = useState<SrRow | null>(null);

  const { data: company, isPending } = useQuery({
    queryKey: ['company', id],
    queryFn: () => getCompany(ctx.db, id),
  });
  const { data: srs = [] } = useQuery({
    queryKey: ['srs', id],
    queryFn: () => listSrs(ctx.db, id),
  });

  if (isPending) return null;
  if (!company) {
    return <PageHeader title={t('errors.notFound')} backTo="/companies" />;
  }

  const digits = (s: string) => withDigits(s, settings.digits);
  const info: [string, React.ReactNode][] = [
    // A mobile-banking company shows its provider where the others show their kind.
    company.mfs_provider
      ? [
          t('mfs.providerLabel'),
          t(`mfs.provider.${company.mfs_provider}`, { defaultValue: company.mfs_provider }),
        ]
      : company.recharge_operator
        ? [
            t('recharge.operatorLabel'),
            t(`recharge.operator.${company.recharge_operator}`, {
              defaultValue: company.recharge_operator,
            }),
          ]
        : [t('companies.kind'), t(`companyKind.${company.kind}`)],
    [
      t('companies.phone'),
      company.phone ? <PhoneNumber key="p" phone={company.phone} name={company.name} /> : '—',
    ],
    [t('companies.address'), company.address ?? '—'],
    [t('term.products'), digits(String(company.product_count))],
    [t('term.payable'), <MoneyText key="b" paisa={company.balance} className="font-medium" />],
    [t('common.note'), company.note ?? '—'],
  ];

  return (
    <div className="w-full">
      <PageHeader
        backTo={`/companies/${companyGroupOf(company)}`}
        title={
          <>
            {company.name}
            {!company.is_active && (
              <Badge className="ml-3 align-middle">{t('common.inactive')}</Badge>
            )}
          </>
        }
        subtitle={company.name_bn}
        actions={
          <>
            {company.balance !== 0 && (
              <span className="rounded-lg border border-line bg-surface px-4 py-1.5">
                <span className="mr-2 text-sm text-muted">
                  {t(company.balance < 0 ? 'payable.theyOwe' : 'term.payable')}
                </span>
                <MoneyText
                  paisa={Math.abs(company.balance)}
                  className={cn(
                    'text-lg font-semibold',
                    company.balance > 0 ? 'text-danger' : 'text-success',
                  )}
                />
              </span>
            )}
            <Button onClick={() => setPaying(true)}>
              <HandCoins className="size-5" aria-hidden />
              {t(company.balance < 0 ? 'payable.receive' : 'payable.pay')}
            </Button>
            <Button variant="outline" onClick={() => setConfirmActive(true)}>
              {t(company.is_active ? 'common.deactivate' : 'common.activate')}
            </Button>
            <Button variant="outline" className="text-danger" onClick={() => setDeleting(true)}>
              <Trash2 className="size-4" aria-hidden />
              {t('common.delete')}
            </Button>
            <Button variant="outline" onClick={() => setEditing(true)}>
              <Pencil className="size-4" aria-hidden />
              {t('common.edit')}
            </Button>
          </>
        }
      />

      <div role="tablist" className="mb-4 flex flex-wrap gap-2">
        {TABS.map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setParams(key === 'info' ? {} : { tab: key }, { replace: true })}
            className={cn(
              'h-10 rounded-full border px-5 transition-colors',
              tab === key
                ? 'border-primary bg-primary font-medium text-primary-fg'
                : 'border-line-strong bg-surface text-muted hover:bg-raised hover:text-ink',
            )}
          >
            {t(label)}
          </button>
        ))}
      </div>

      {tab === 'purchases' && <PurchasesTab company={company} />}
      {tab === 'ledger' && <LedgerTab company={company} />}
      {tab === 'order' && <OrderTab company={company} srs={srs} />}
      {tab === 'info' && (
        <>
          <section className="rounded-xl border border-line bg-surface p-6 shadow-card">
            <dl className="grid grid-cols-3 gap-x-6 gap-y-4">
              {info.map(([label, value]) => (
                <div key={label}>
                  <dt className="text-sm text-muted">{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          </section>

          <section className="mt-5 rounded-xl border border-line bg-surface shadow-card">
            <div className="flex items-center gap-3 border-b border-line px-6 py-4">
              <h2 className="flex-1 text-lg font-semibold">{t('sr.title')}</h2>
              <Button onClick={() => setSrForm({ open: true })}>
                <Plus className="size-5" aria-hidden />
                {t('sr.new')}
              </Button>
            </div>
            {srs.length === 0 ? (
              <EmptyState icon={UserRound} title={t('sr.empty')} help={t('sr.emptyHelp')} />
            ) : (
              <ul>
                {srs.map((sr) => {
                  const days = parseVisitDays(sr.visit_days);
                  return (
                    <li
                      key={sr.id}
                      className="flex flex-wrap items-center gap-4 border-b border-line px-6 py-4 last:border-b-0"
                    >
                      <div className="min-w-48 flex-1">
                        <p className="font-medium">{sr.name}</p>
                        <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-muted">
                          {sr.phone || sr.phone2
                            ? [sr.phone, sr.phone2]
                                .filter(Boolean)
                                .map((p) => (
                                  <PhoneNumber key={p} phone={p as string} name={sr.name} />
                                ))
                            : '—'}
                        </p>
                        {sr.note && <p className="text-sm text-subtle">{sr.note}</p>}
                      </div>
                      <div className="flex flex-1 flex-wrap items-center gap-2">
                        {WEEK_ORDER.filter((d) => days.includes(d)).map((d) => (
                          <Badge key={d} tone="accent">
                            {t(`weekday.${d}`)}
                          </Badge>
                        ))}
                        {sr.visit_note && (
                          <span className="text-sm text-muted">{sr.visit_note}</span>
                        )}
                      </div>
                      <Button
                        variant="ghost"
                        aria-label={t('common.edit')}
                        title={t('common.edit')}
                        onClick={() => setSrForm({ open: true, sr })}
                      >
                        <Pencil className="size-4" aria-hidden />
                      </Button>
                      <Button
                        variant="ghost"
                        aria-label={t('common.delete')}
                        title={t('common.delete')}
                        onClick={() => setSrToRemove(sr)}
                      >
                        <Trash2 className="size-4 text-danger" aria-hidden />
                      </Button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </>
      )}

      <PayCompanyDialog companyId={company.id} open={paying} onOpenChange={setPaying} />
      <CompanyFormDialog open={editing} onOpenChange={setEditing} company={company} />
      <SrFormDialog
        open={srForm.open}
        onOpenChange={(open) => setSrForm((s) => ({ ...s, open }))}
        companyId={company.id}
        sr={srForm.sr}
      />
      <ConfirmDialog
        open={confirmActive}
        onOpenChange={setConfirmActive}
        title={t(company.is_active ? 'companies.deactivateTitle' : 'companies.activateTitle', {
          name: company.name,
        })}
        description={t(company.is_active ? 'companies.deactivateBody' : 'companies.activateBody')}
        danger={!!company.is_active}
        onConfirm={() => void save(() => setCompanyActive(ctx, company.id, !company.is_active))}
      />
      <DeleteDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={t('delete.companyTitle')}
        name={company.name}
        description={t('delete.companyBody')}
        onConfirm={() =>
          void save(() => deleteCompany(ctx, company.id), 'common.deleted').then(
            (ok) => ok && navigate(`/companies/${companyGroupOf(company)}`),
          )
        }
      />
      <DeleteDialog
        open={!!srToRemove}
        onOpenChange={(open) => !open && setSrToRemove(null)}
        title={t('sr.removeTitle', { name: srToRemove?.name ?? '' })}
        name={srToRemove?.name}
        description={t('sr.removeBody')}
        onConfirm={() => {
          if (srToRemove) void save(() => removeSr(ctx, srToRemove.id), 'common.deleted');
        }}
      />
    </div>
  );
}
