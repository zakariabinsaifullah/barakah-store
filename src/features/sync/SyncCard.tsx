import { useQuery } from '@tanstack/react-query';
import { ClipboardCopy, LogOut, RefreshCw, ScrollText } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useApp } from '@/app/appContext';
import { useSettings } from '@/app/settingsContext';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { FormDialog } from '@/components/ui/dialog';
import { CheckField, TextField } from '@/components/ui/field';
import { getAllSettings } from '@/db/repos/settingsRepo';
import { listSyncLog } from '@/db/repos/syncRepo';
import { dhakaDateOf, formatDate } from '@/domain/dates';
import { withDigits } from '@/domain/digits';
import { toSyncError } from '@/sync/firebase';
import { currentSyncManager } from '@/sync/manager';
import { READ_LIMIT, WRITE_LIMIT } from '@/sync/quota';
import { useSync } from '@/sync/useSync';

const STATUS_TONE = {
  off: 'neutral',
  signedOut: 'warning',
  idle: 'success',
  syncing: 'accent',
  offline: 'warning',
  quota: 'warning',
  error: 'danger',
} as const;

function SyncLog() {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { settings } = useSettings();
  const { data: rows = [] } = useQuery({
    queryKey: ['sync-log'],
    queryFn: () => listSyncLog(ctx.db),
  });
  const d = settings.digits;
  if (rows.length === 0) return <p className="text-muted">{t('sync.logEmpty')}</p>;
  return (
    <ul className="divide-y divide-line rounded-lg border border-line">
      {rows.map((r) => (
        <li key={r.id} className="flex items-center gap-4 px-4 py-2">
          <span className="w-44 text-sm text-muted tabular-nums">
            {formatDate(dhakaDateOf(r.at), settings.language, d)} ·{' '}
            {withDigits(r.at.slice(11, 19), d)}
          </span>
          <span className={r.kind === 'error' ? 'text-danger' : ''}>
            {r.kind === 'push' && t('sync.logPush', { count: withDigits(r.message, d) })}
            {r.kind === 'pull' && t('sync.logPull', { count: withDigits(r.message, d) })}
            {r.kind === 'error' && t(`sync.error.${r.message}`, { defaultValue: r.message })}
            {r.kind === 'info' && r.message}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Settings → ক্লাউড সিঙ্ক: connect the shop's own free Firebase project and keep devices in step. */
export function SyncCard() {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { settings } = useSettings();
  const sync = useSync();
  const manager = currentSyncManager();
  const [config, setConfig] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [showLog, setShowLog] = useState(false);
  const [editConfig, setEditConfig] = useState(false);
  const num = (n: number) => withDigits(String(n), settings.digits);

  const run = async (action: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    try {
      await action();
      if (done) toast.success(t(done));
    } catch (e) {
      toast.error(t(`sync.error.${toSyncError(e).code}`));
    } finally {
      setBusy(false);
    }
  };
  const copyConfig = async () => {
    const raw = await getAllSettings(ctx.db);
    await navigator.clipboard.writeText(raw.firebase_config ?? '');
    toast.success(t('sync.configCopied'));
  };
  if (!manager) return null;

  return (
    <section className="rounded-xl border border-line bg-surface p-6 shadow-card">
      <div className="flex items-center gap-3">
        <h2 className="flex-1 text-lg font-semibold">{t('sync.title')}</h2>
        <Badge tone={STATUS_TONE[sync.status]}>{t(`sync.status.${sync.status}`)}</Badge>
      </div>
      <p className="text-sm text-muted">{t('sync.help')}</p>

      {(!sync.configured || editConfig) && (
        <div className="mt-4">
          <label htmlFor="fb-config" className="mb-1 block text-sm font-medium text-muted">
            {t('sync.config')}
          </label>
          <textarea
            id="fb-config"
            rows={6}
            value={config}
            onChange={(e) => setConfig(e.target.value)}
            placeholder={'{ "apiKey": "…", "authDomain": "…", "projectId": "…", "appId": "…" }'}
            spellCheck={false}
            className="w-full rounded-lg border border-line-strong bg-surface px-3 py-2 font-mono text-sm"
          />
          <p className="mt-1 text-sm text-subtle">{t('sync.configHint')}</p>
          <div className="mt-3 flex justify-end gap-3">
            {editConfig && (
              <Button variant="outline" onClick={() => setEditConfig(false)}>
                {t('common.cancel')}
              </Button>
            )}
            <Button
              disabled={busy || !config.trim()}
              onClick={() =>
                void run(async () => {
                  await manager.saveConfig(config);
                  setConfig('');
                  setEditConfig(false);
                }, 'common.saved')
              }
            >
              {t('sync.saveConfig')}
            </Button>
          </div>
        </div>
      )}

      {sync.configured && !editConfig && !sync.email && (
        <form
          className="mt-4 grid grid-cols-3 items-end gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              await manager.signIn(email, password);
              setPassword('');
              await manager.setEnabled(true);
            }, 'sync.signedIn');
          }}
        >
          <TextField
            label={t('sync.email')}
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <TextField
            label={t('sync.password')}
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <Button type="submit" disabled={busy || !email.trim() || !password}>
            {t('sync.signIn')}
          </Button>
          <button
            type="button"
            className="col-span-3 text-left text-sm text-accent underline"
            onClick={() => setEditConfig(true)}
          >
            {t('sync.changeConfig')}
          </button>
        </form>
      )}

      {sync.configured && !editConfig && sync.email && (
        <>
          <dl className="mt-4 grid grid-cols-4 gap-px overflow-hidden rounded-lg border border-line bg-line">
            {(
              [
                [t('sync.account'), sync.email],
                [
                  t('sync.last'),
                  sync.lastSyncAt
                    ? `${formatDate(dhakaDateOf(sync.lastSyncAt), settings.language, settings.digits)} · ${withDigits(sync.lastSyncAt.slice(11, 16), settings.digits)}`
                    : t('sync.never'),
                ],
                [t('sync.pending'), num(sync.pending)],
                [
                  t('sync.quota'),
                  sync.quota
                    ? `${num(sync.quota.writes)} / ${num(WRITE_LIMIT)} · ${num(sync.quota.reads)} / ${num(READ_LIMIT)}`
                    : '—',
                ],
              ] as [string, string][]
            ).map(([label, value]) => (
              <div key={label} className="bg-surface px-4 py-3">
                <dt className="text-sm text-muted">{label}</dt>
                <dd className="font-medium break-all">{value}</dd>
              </div>
            ))}
          </dl>
          {sync.error && (
            <p
              role="alert"
              className="mt-3 rounded-lg border border-danger/40 bg-danger/10 px-4 py-3 text-danger"
            >
              {t(sync.error)}
            </p>
          )}
          {sync.clockWrong && (
            <p
              role="alert"
              className="mt-3 rounded-lg border border-danger/40 bg-danger/10 px-4 py-3 text-danger"
            >
              {t('sync.clockWrong')}
            </p>
          )}
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <CheckField
              label={t('sync.enabled')}
              checked={sync.enabled}
              onChange={(e) => void run(() => manager.setEnabled(e.target.checked))}
            />
            <Button
              disabled={busy || !sync.enabled || sync.status === 'syncing'}
              onClick={() => void run(() => manager.syncNow())}
            >
              <RefreshCw className="size-5" aria-hidden />
              {t('term.syncNow')}
            </Button>
            <Button variant="outline" onClick={() => setShowLog(true)}>
              <ScrollText className="size-5" aria-hidden />
              {t('sync.log')}
            </Button>
            <Button variant="outline" onClick={() => void copyConfig()}>
              <ClipboardCopy className="size-5" aria-hidden />
              {t('sync.copyConfig')}
            </Button>
            <Button
              variant="outline"
              className="ml-auto"
              onClick={() => void run(() => manager.signOut())}
            >
              <LogOut className="size-5" aria-hidden />
              {t('sync.signOut')}
            </Button>
          </div>
        </>
      )}

      <FormDialog open={showLog} onOpenChange={setShowLog} title={t('sync.log')} wide>
        {showLog && <SyncLog />}
      </FormDialog>
    </section>
  );
}
