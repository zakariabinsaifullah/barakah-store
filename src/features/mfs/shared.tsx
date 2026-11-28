import { useTranslation } from 'react-i18next';
import type { MfsAccountRow, MfsProvider } from '@/db/repos/mfsRepo';
import { cn } from '@/lib/cn';

/** Each provider's own colour, used only as a small mark so the names are told apart at a glance. */
const DOT: Record<MfsProvider, string> = {
  bkash: 'bg-[#e2136e]',
  nagad: 'bg-[#f6921e]',
  rocket: 'bg-[#8c3494]',
  upay: 'bg-[#ffc40c]',
  surecash: 'bg-[#1c75bc]',
  mcash: 'bg-[#00a651]',
  mycash: 'bg-[#ed1c24]',
  okwallet: 'bg-[#0072bc]',
  tap: 'bg-[#6a2c91]',
  telecash: 'bg-[#00aeef]',
  islamicwallet: 'bg-[#007a3d]',
  meghnapay: 'bg-[#f58220]',
  cellfin: 'bg-[#00843d]',
  other: 'bg-subtle',
};

export function ProviderDot({
  provider,
  className,
}: {
  provider: MfsProvider;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        'inline-block size-2.5 shrink-0 rounded-full',
        DOT[provider] ?? 'bg-subtle',
        className,
      )}
    />
  );
}

/** "বিকাশ · এজেন্ট" */
export function AccountName({
  account,
}: {
  account: Pick<MfsAccountRow, 'provider' | 'account_type' | 'label'>;
}) {
  const { t } = useTranslation();
  return (
    <span className="inline-flex items-center gap-2">
      <ProviderDot provider={account.provider} />
      <span>
        {t(`mfs.provider.${account.provider}`)}
        <span className="text-muted">
          {' '}
          · {account.label || t(`mfs.accountType.${account.account_type}`)}
        </span>
      </span>
    </span>
  );
}

export const chip = (on: boolean) =>
  cn(
    'h-10 rounded-full border px-4 transition-colors',
    on
      ? 'border-primary bg-primary font-medium text-primary-fg'
      : 'border-line-strong bg-surface text-muted hover:bg-raised hover:text-ink',
  );

export const card = 'rounded-xl border border-line bg-surface shadow-card';
