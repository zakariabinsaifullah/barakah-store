import { useQuery, useQueryClient } from '@tanstack/react-query';
import { MessageSquareText, RefreshCw, Smartphone } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { useApp } from '@/app/appContext';
import { useSettings } from '@/app/settingsContext';
import { QrImage } from '@/components/PhoneQr';
import { Button } from '@/components/ui/button';
import { CheckField, TextField } from '@/components/ui/field';
import {
  addInboxSms,
  type BridgeSettings,
  countNewInbox,
  DEFAULT_BRIDGE_PORT,
  getBridgeSettings,
  setBridgeSettings,
} from '@/db/repos/bridgeRepo';
import { withDigits } from '@/domain/digits';
import { cn } from '@/lib/cn';
import {
  bridgeStatus,
  bridgeUrl,
  newPairingCode,
  PHONE_SEEN_SECS,
  pushDial,
  startBridge,
  stopBridge,
  takeSms,
} from './bridge';

export function useBridgeSettings() {
  const { ctx } = useApp();
  return useQuery({ queryKey: ['bridge', 'settings'], queryFn: () => getBridgeSettings(ctx.db) });
}

/** Is the phone page open and reachable right now? Polled only while the bridge is on. */
export function useBridgeStatus(enabled: boolean) {
  return useQuery({
    queryKey: ['bridge', 'status'],
    queryFn: bridgeStatus,
    enabled,
    refetchInterval: 3000,
  });
}

/**
 * Runs in the background of the app when the bridge is switched on: keeps the local server up
 * and moves SMS texts the phone handed over into the inbox. Renders nothing.
 */
export function BridgeRunner() {
  const { ctx } = useApp();
  const queryClient = useQueryClient();
  const { data: s } = useBridgeSettings();
  const on = !!s?.enabled && !!s.token;
  const port = s?.port;
  const token = s?.token;

  useEffect(() => {
    if (!on || !port || !token) {
      void stopBridge().catch(() => undefined);
      return;
    }
    let cancelled = false;
    void startBridge(port, token)
      .then((info) => !cancelled && queryClient.setQueryData(['bridge', 'info'], info))
      .catch(() => !cancelled && queryClient.setQueryData(['bridge', 'info'], null));
    const timer = window.setInterval(() => {
      void takeSms()
        .then(async (list) => {
          let added = 0;
          // One by one: the messages have already left the queue, so a problem with one of
          // them must not lose the others.
          for (const sms of list) {
            try {
              if (await addInboxSms(ctx.db, sms)) added += 1;
            } catch (e) {
              console.error(e);
            }
          }
          if (added > 0) await queryClient.invalidateQueries({ queryKey: ['bridge', 'inbox'] });
        })
        .catch(() => undefined);
    }, 3000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [on, port, token, ctx.db, queryClient]);
  return null;
}

/** Top bar: how many SMS texts are waiting to be looked at. Hidden when there are none. */
export function InboxChip() {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { settings } = useSettings();
  const { data: count = 0 } = useQuery({
    queryKey: ['bridge', 'inbox', 'count'],
    queryFn: () => countNewInbox(ctx.db),
  });
  if (count === 0) return null;
  return (
    <Link
      to="/mfs/inbox"
      className="flex h-9 shrink-0 items-center gap-2 rounded-lg border border-accent/50 bg-accent/10 px-3 text-sm font-medium text-accent hover:bg-accent/20"
    >
      <MessageSquareText className="size-4.5" aria-hidden />
      {t('bridge.inboxChip', { count: withDigits(String(count), settings.digits) })}
    </Link>
  );
}

/** Settings: switch the bridge on, pair a phone by QR, and send a test to verify it. */
export function BridgeCard() {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const queryClient = useQueryClient();
  const { data: s } = useBridgeSettings();
  const { data: info } = useQuery<{ port: number; ips: string[] } | null>({
    queryKey: ['bridge', 'info'],
    queryFn: () => null,
    staleTime: Infinity,
  });
  const { data: status } = useBridgeStatus(!!s?.enabled);
  const [port, setPort] = useState<string | null>(null);
  const [ip, setIp] = useState('');
  const seen = status?.last_seen_secs != null && status.last_seen_secs <= PHONE_SEEN_SECS;

  const change = async (patch: Partial<BridgeSettings>) => {
    if (!s) return;
    const next = { ...s, ...patch };
    if (next.enabled && !next.token) next.token = newPairingCode();
    try {
      await setBridgeSettings(ctx.db, next);
      await queryClient.invalidateQueries({ queryKey: ['bridge', 'settings'] });
    } catch {
      toast.error(t('common.saveFailed'));
    }
  };
  const ips = info?.ips ?? [];
  const chosen = ips.includes(ip) ? ip : (ips[0] ?? '');
  const url = s && chosen ? bridgeUrl(chosen, s.port, s.token) : '';
  const portNumber = Number(port ?? s?.port ?? DEFAULT_BRIDGE_PORT);
  const portBad = !Number.isInteger(portNumber) || portNumber < 1024 || portNumber > 65535;

  return (
    <section className="rounded-xl border border-line bg-surface p-6 shadow-card">
      <h2 className="flex items-center gap-2 text-lg font-semibold">
        <Smartphone className="size-5 text-muted" aria-hidden />
        {t('bridge.title')}
      </h2>
      <p className="mt-1 text-muted">{t('bridge.help')}</p>
      <CheckField
        className="mt-4"
        label={t('bridge.enable')}
        checked={!!s?.enabled}
        onChange={(e) => void change({ enabled: e.target.checked })}
      />

      {s?.enabled && (
        <div className="mt-5 grid grid-cols-[auto_minmax(0,1fr)] gap-6">
          <div className="text-center">
            {url ? (
              <QrImage text={url} label={t('bridge.qr')} />
            ) : (
              <div className="flex size-56 items-center justify-center rounded-lg bg-raised px-4 text-sm text-muted">
                {t(info === null ? 'bridge.startFailed' : 'bridge.noNetwork')}
              </div>
            )}
            <p className="mt-2 text-sm text-muted">{t('bridge.qr')}</p>
          </div>
          <div className="min-w-0 space-y-4">
            <ol className="list-decimal space-y-1 pl-5 text-muted">
              <li>{t('bridge.step1')}</li>
              <li>{t('bridge.step2')}</li>
              <li>{t('bridge.step3')}</li>
            </ol>
            {url && (
              <p className="rounded-lg bg-raised px-3 py-2 font-mono text-sm break-all">{url}</p>
            )}
            {ips.length > 1 && (
              <div role="group" className="flex flex-wrap gap-2">
                {ips.map((a) => (
                  <button
                    key={a}
                    type="button"
                    aria-pressed={a === chosen}
                    onClick={() => setIp(a)}
                    className={cn(
                      'rounded-lg border px-3 py-1.5 font-mono text-sm',
                      a === chosen ? 'border-accent bg-selected' : 'border-line-strong',
                    )}
                  >
                    {a}
                  </button>
                ))}
              </div>
            )}
            <p
              className={cn(
                'flex items-center gap-2 font-medium',
                seen ? 'text-success' : 'text-muted',
              )}
            >
              <span
                aria-hidden
                className={cn('size-2.5 rounded-full', seen ? 'bg-success' : 'bg-subtle')}
              />
              {t(seen ? 'bridge.phoneOn' : 'bridge.phoneOff')}
            </p>
            <div className="flex flex-wrap items-end gap-3">
              <Button
                variant="outline"
                onClick={() =>
                  void pushDial({
                    id: `test-${Date.now()}`,
                    title: t('bridge.testTitle'),
                    sub: t('bridge.testSub'),
                    dial: '*#06#',
                  })
                    .then(() => toast.success(t(seen ? 'bridge.testSent' : 'bridge.testQueued')))
                    .catch(() => toast.error(t('bridge.startFailed')))
                }
              >
                {t('bridge.test')}
              </Button>
              <Button variant="outline" onClick={() => void change({ token: newPairingCode() })}>
                <RefreshCw className="size-4.5" aria-hidden />
                {t('bridge.newCode')}
              </Button>
              <TextField
                className="w-36"
                label={t('bridge.port')}
                inputMode="numeric"
                value={port ?? String(s.port)}
                onChange={(e) => setPort(e.target.value)}
                error={portBad ? 'errors.badNumber' : undefined}
              />
              <Button
                variant="outline"
                disabled={portBad || port === null || portNumber === s.port}
                onClick={() => void change({ port: portNumber }).then(() => setPort(null))}
              >
                {t('common.save')}
              </Button>
            </div>
            <p className="text-sm text-subtle">{t('bridge.safety')}</p>
          </div>
        </div>
      )}
    </section>
  );
}
