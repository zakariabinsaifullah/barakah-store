import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, MessageSquareText, X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { useApp } from '@/app/appContext';
import { useSettings } from '@/app/settingsContext';
import { EmptyState } from '@/components/EmptyState';
import { PageHeader } from '@/components/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DateText, MoneyText } from '@/components/values';
import {
  addInboxSms,
  type InboxRow,
  type InboxStatus,
  listInbox,
  setInboxStatus,
} from '@/db/repos/bridgeRepo';
import { dhakaDateOf } from '@/domain/dates';
import { withDigits } from '@/domain/digits';
import { highlightSms, parseSms, type SmsPartKind } from '@/domain/smsParse';
import { cn } from '@/lib/cn';

const card = 'rounded-xl border border-line bg-surface shadow-card';
const chip = (on: boolean) =>
  cn(
    'h-10 rounded-full border px-4 transition-colors',
    on
      ? 'border-primary bg-primary font-medium text-primary-fg'
      : 'border-line-strong bg-surface text-muted hover:bg-raised hover:text-ink',
  );

/**
 * How the important parts of a message are shown: larger and bold, each kind in its own colour,
 * so the amount, the number, the balance and the TrxID can be read at a glance.
 */
const BIG = 'text-[1.3em] font-bold tabular-nums';
const PART: Record<SmsPartKind, string> = {
  amount: cn(BIG, 'text-accent'),
  phone: cn(BIG, 'text-warning'),
  balance: cn(BIG, 'text-success'),
  trx: cn(BIG, 'rounded bg-raised px-1.5 font-mono tracking-wide text-ink'),
  fee: 'font-semibold text-ink',
};
const DOT: Record<SmsPartKind, string> = {
  amount: 'bg-accent',
  phone: 'bg-warning',
  balance: 'bg-success',
  trx: 'bg-ink',
  fee: 'bg-muted',
};
const LEGEND: SmsPartKind[] = ['amount', 'phone', 'balance', 'trx'];

/** What the transaction form is given to start with; the person checks and saves it. */
export interface MfsPrefill {
  inboxId: number;
  provider: string | null;
  type: 'cash_in' | 'cash_out' | 'send_money' | null;
  phone: string | null;
  amount: number | null;
  /** The fee the message states (send money), in paisa. */
  fee: number | null;
  trxId: string | null;
}

/**
 * "এসএমএস ইনবক্স": confirmation messages from the phone (or pasted by hand). The app only
 * suggests what each one says; nothing is recorded until a person opens it and saves.
 */
export function InboxPage() {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { settings } = useSettings();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<InboxStatus | 'all'>('new');
  const [text, setText] = useState('');
  const { data: rows = [] } = useQuery({
    queryKey: ['bridge', 'inbox', status],
    queryFn: () => listInbox(ctx.db, status),
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['bridge', 'inbox'] });
  const mark = (row: InboxRow, next: InboxStatus) =>
    void setInboxStatus(ctx.db, row.id, next).then(refresh);

  const add = () => {
    if (!text.trim()) return;
    void addInboxSms(ctx.db, { body: text }).then((isNew) => {
      toast[isNew ? 'success' : 'info'](t(isNew ? 'bridge.pasted' : 'bridge.pastedTwice'));
      setText('');
      void refresh();
    });
  };

  return (
    <div className="flex h-full flex-col">
      <PageHeader title={t('nav.inbox')} subtitle={t('bridge.inboxHelp')} />
      <section className={cn(card, 'mb-4 p-5')}>
        <label htmlFor="paste-sms" className="mb-1 block text-sm font-medium text-muted">
          {t('bridge.pasteLabel')}
        </label>
        <div className="flex gap-3">
          <textarea
            id="paste-sms"
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={2}
            placeholder={t('bridge.pastePlaceholder')}
            className="min-w-0 flex-1 rounded-lg border border-line-strong bg-surface px-3 py-2 placeholder:text-subtle"
          />
          <Button onClick={add} disabled={!text.trim()}>
            {t('bridge.pasteAdd')}
          </Button>
        </div>
      </section>

      <div role="group" className="mb-3 flex flex-wrap gap-2">
        {(['new', 'done', 'dismissed', 'all'] as const).map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={status === value}
            onClick={() => setStatus(value)}
            className={chip(status === value)}
          >
            {t(`bridge.status.${value}`)}
          </button>
        ))}
      </div>

      {rows.length === 0 ? (
        <div className={card}>
          <EmptyState
            icon={MessageSquareText}
            title={t('bridge.inboxEmpty')}
            help={t('bridge.inboxEmptyHelp')}
          />
        </div>
      ) : (
        <>
          {/* What the colours in the messages mean. */}
          <p className="mb-2 flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted">
            {LEGEND.map((kind) => (
              <span key={kind} className="flex items-center gap-1.5">
                <span aria-hidden className={cn('size-2.5 rounded-full', DOT[kind])} />
                {t(`bridge.part.${kind}`)}
              </span>
            ))}
          </p>
          <ul className="min-h-0 flex-1 space-y-3 overflow-y-auto">
            {rows.map((row) => {
              const p = parseSms(row.sender, row.body);
              const usable =
                p.kind === 'cash_in' || p.kind === 'cash_out' || p.kind === 'send_money';
              const prefill: MfsPrefill = {
                inboxId: row.id,
                provider: p.provider,
                type: usable ? (p.kind as MfsPrefill['type']) : null,
                phone: p.phone,
                amount: p.amount,
                fee: p.kind === 'send_money' ? p.fee : null,
                trxId: p.trxId,
              };
              return (
                <li key={row.id} className={cn(card, 'p-4', row.status !== 'new' && 'opacity-70')}>
                  <div className="flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm text-muted">
                        {row.sender && (
                          <span className="mr-2 font-medium text-ink">{row.sender}</span>
                        )}
                        <DateText date={dhakaDateOf(row.received_at)} />{' '}
                        {withDigits(row.received_at.slice(11, 16), settings.digits)}
                        {row.status !== 'new' && (
                          <Badge className="ml-2">{t(`bridge.status.${row.status}`)}</Badge>
                        )}
                      </p>
                      <p className="mt-1.5 leading-relaxed break-words whitespace-pre-wrap">
                        {highlightSms(row.body).map((part, i) =>
                          part.kind ? (
                            <span
                              key={i}
                              title={t(`bridge.part.${part.kind}`)}
                              className={PART[part.kind]}
                            >
                              {part.text}
                            </span>
                          ) : (
                            part.text
                          ),
                        )}
                      </p>
                    </div>
                    {row.status === 'new' && (
                      <button
                        type="button"
                        title={t('bridge.dismiss')}
                        aria-label={t('bridge.dismiss')}
                        onClick={() => mark(row, 'dismissed')}
                        className="flex size-8 shrink-0 items-center justify-center rounded-md text-muted hover:bg-raised hover:text-ink"
                      >
                        <X className="size-4.5" aria-hidden />
                      </button>
                    )}
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-line pt-3 text-sm">
                    <span className="text-muted">{t('bridge.reads')}</span>
                    {p.provider && (
                      <Badge tone="accent">
                        {t(`mfs.provider.${p.provider}`, { defaultValue: p.provider })}
                      </Badge>
                    )}
                    {p.kind && (
                      <span className="font-medium">
                        {t(p.kind === 'recharge' ? 'recharge.txn.recharge' : `mfs.txn.${p.kind}`)}
                      </span>
                    )}
                    {p.amount !== null && <MoneyText paisa={p.amount} className="font-semibold" />}
                    {p.phone && <span className="tabular-nums">{p.phone}</span>}
                    {p.trxId && (
                      <span className="text-muted">
                        {t('mfs.trxId')} {p.trxId}
                      </span>
                    )}
                    {p.balance !== null && (
                      <span className="text-muted">
                        {t('bridge.balanceSays')} <MoneyText paisa={p.balance} />
                      </span>
                    )}
                    {!p.kind && p.amount === null && (
                      <span className="text-warning">{t('bridge.cantRead')}</span>
                    )}
                    {row.status === 'new' && (
                      <span className="ml-auto flex gap-2">
                        <Button variant="outline" onClick={() => mark(row, 'done')}>
                          {t('bridge.alreadyDone')}
                        </Button>
                        {/* Only a cash in, cash out or send money can be written from here. A
                          commission or recharge message would open as a "cash in" and move
                          the wallet the wrong way. */}
                        {usable && (
                          <Button onClick={() => navigate('/mfs/new', { state: { prefill } })}>
                            {t('bridge.record')}
                            <ArrowRight className="size-4.5" aria-hidden />
                          </Button>
                        )}
                      </span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}
