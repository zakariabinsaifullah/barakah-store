import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Building2, HandCoins, Plus } from 'lucide-react';
import { useDeferredValue, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { useApp } from '@/app/appContext';
import { useSettings } from '@/app/settingsContext';
import { EmptyState } from '@/components/EmptyState';
import { PageHeader } from '@/components/PageHeader';
import { SearchBox } from '@/components/SearchBox';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CheckField } from '@/components/ui/field';
import { MoneyText } from '@/components/values';
import { type Column, VirtualTable } from '@/components/VirtualTable';
import { type CompanyGroup, type CompanyListRow, listCompanies } from '@/db/repos/companiesRepo';
import { withDigits } from '@/domain/digits';
import { CompanyFormDialog } from './CompanyForm';
import { PayCompanyDialog } from './CompanyTabs';
import { PhoneNumber } from '@/components/PhoneQr';
import type { MfsProvider } from '@/db/repos/mfsRepo';
import { ProviderDot } from '../mfs/shared';
import { OperatorName } from '../recharge/shared';

export function CompaniesPage({ group }: { group: CompanyGroup }) {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { settings } = useSettings();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [includeInactive, setIncludeInactive] = useState(false);
  const [adding, setAdding] = useState(false);
  const [payingId, setPayingId] = useState<string | null>(null);
  const term = useDeferredValue(search);

  const { data: rows = [] } = useQuery({
    queryKey: ['companies', group, term, includeInactive],
    queryFn: () => listCompanies(ctx.db, { group, search: term, includeInactive }),
    placeholderData: keepPreviousData,
  });

  const num = (n: number) => withDigits(String(n), settings.digits);
  const columns: Column<CompanyListRow>[] = [
    {
      key: 'name',
      header: t('companies.name'),
      width: '2.4fr',
      render: (c) => (
        <div>
          <span className="font-medium">{c.name}</span>
          {c.name_bn && <span className="ml-2 text-muted">{c.name_bn}</span>}
          {!c.is_active && <Badge className="ml-2">{t('common.inactive')}</Badge>}
        </div>
      ),
    },
    // Mobile-banking companies: which service (bKash, Nagad, Upay, …) each one is.
    ...(group === 'mfs'
      ? [
          {
            key: 'provider',
            header: t('mfs.providerLabel'),
            width: '1.2fr',
            render: (c: CompanyListRow) =>
              c.mfs_provider ? (
                <span className="inline-flex items-center gap-2">
                  <ProviderDot provider={c.mfs_provider as MfsProvider} />
                  {t(`mfs.provider.${c.mfs_provider}`, { defaultValue: c.mfs_provider })}
                </span>
              ) : (
                '—'
              ),
          } satisfies Column<CompanyListRow>,
        ]
      : []),
    // Recharge distributors: which operator each one supplies.
    ...(group === 'recharge'
      ? [
          {
            key: 'operator',
            header: t('recharge.operatorLabel'),
            width: '1.2fr',
            render: (c: CompanyListRow) =>
              c.recharge_operator ? <OperatorName operator={c.recharge_operator} /> : '—',
          } satisfies Column<CompanyListRow>,
        ]
      : []),
    {
      key: 'srName',
      header: t('companies.srName'),
      width: '1.6fr',
      render: (c) =>
        c.sr_names ? (
          <span className="whitespace-pre-line">{c.sr_names}</span>
        ) : (
          <span className="text-subtle">{t('companies.noSr')}</span>
        ),
    },
    {
      key: 'srPhone',
      header: t('companies.srPhone'),
      width: '1.4fr',
      render: (c) =>
        c.sr_phones ? (
          // One line per SR, in the same order as the names beside it.
          <span className="flex flex-col gap-0.5">
            {c.sr_phones.split('\n').map((p, i) =>
              p === '—' ? (
                <span key={i} className="text-subtle">
                  —
                </span>
              ) : (
                <PhoneNumber key={i} phone={p} name={c.sr_names?.split('\n')[i] ?? c.name} />
              ),
            )}
          </span>
        ) : (
          <span className="text-subtle">—</span>
        ),
    },
    {
      key: 'products',
      header: t('term.products'),
      width: '0.6fr',
      align: 'right',
      render: (c) => num(c.product_count),
    },
    {
      key: 'payable',
      header: t('term.payable'),
      width: '1.2fr',
      align: 'right',
      render: (c) =>
        c.balance < 0 ? (
          // The company owes the shop (a return was worth more than the shop still owed).
          <span className="font-medium text-success">
            {t('payable.theyOweShort')} <MoneyText paisa={-c.balance} />
          </span>
        ) : (
          <MoneyText paisa={c.balance} className={c.balance > 0 ? 'font-medium' : 'text-subtle'} />
        ),
    },
    {
      key: 'pay',
      header: '',
      width: '9rem',
      align: 'right',
      render: (c) =>
        c.balance !== 0 && (
          <Button
            variant="outline"
            className="min-h-9 px-3"
            onClick={(e) => {
              // The row itself opens the company; this button only pays.
              e.stopPropagation();
              setPayingId(c.id);
            }}
          >
            <HandCoins className="size-4" aria-hidden />
            {t(c.balance < 0 ? 'payable.receiveShort' : 'payable.pay')}
          </Button>
        ),
    },
  ];

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title={t(
          group === 'medicine'
            ? 'companies.medicineTitle'
            : group === 'mfs'
              ? 'companies.mfsTitle'
              : group === 'recharge'
                ? 'companies.rechargeTitle'
                : 'companies.varietyTitle',
        )}
        actions={
          <Button onClick={() => setAdding(true)}>
            <Plus className="size-5" aria-hidden />
            {t('companies.new')}
          </Button>
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-4">
        <SearchBox
          value={search}
          onChange={setSearch}
          placeholder={t('companies.searchPlaceholder')}
          className="w-96"
          autoFocus
        />
        <CheckField
          label={t('common.showInactive')}
          checked={includeInactive}
          onChange={(e) => setIncludeInactive(e.target.checked)}
        />
      </div>
      <VirtualTable
        rows={rows}
        columns={columns}
        getKey={(c) => c.id}
        onRowClick={(c) => navigate(`/companies/${c.id}`)}
        empty={
          <EmptyState
            icon={Building2}
            title={t(search ? 'common.nothingFound' : 'companies.empty')}
            help={search ? undefined : t('companies.emptyHelp')}
          />
        }
      />
      <PayCompanyDialog
        companyId={payingId}
        open={!!payingId}
        onOpenChange={(open) => !open && setPayingId(null)}
      />
      <CompanyFormDialog
        defaultKind={group === 'medicine' ? 'pharma' : group === 'variety' ? 'fmcg' : 'other'}
        mfs={group === 'mfs'}
        recharge={group === 'recharge'}
        open={adding}
        onOpenChange={setAdding}
        onSaved={(id) => navigate(`/companies/${id}`)}
      />
    </div>
  );
}
