import { useQuery } from '@tanstack/react-query';
import { Skull, TriangleAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useApp } from '@/app/appContext';
import { useSettings } from '@/app/settingsContext';
import { backupNow, parseBackupState, resetApp } from '@/backup/backup';
import { stopBridge } from '@/bridge/bridge';
import { Button } from '@/components/ui/button';
import { FormActions, FormDialog } from '@/components/ui/dialog';
import { CheckField, TextField } from '@/components/ui/field';
import { dataCounts } from '@/db/repos/resetRepo';
import { getAllSettings } from '@/db/repos/settingsRepo';
import { toEnglishDigits, withDigits } from '@/domain/digits';
import { verifyPin } from '@/domain/pin';
import { parsePinState } from '@/features/lock/pinState';
import { currentSyncManager } from '@/sync/manager';

/** The word for the second layer. Either spelling is accepted. */
const WORDS = ['RESET', 'রিসেট'];
/** Seconds the last button stays locked, so it cannot be pressed in a hurry. */
const WAIT_SECONDS = 10;

function Steps({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const app = useApp();
  const { settings } = useSettings();
  const num = (n: number) => withDigits(String(n), settings.digits);
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [typed, setTyped] = useState('');
  const [pin, setPin] = useState('');
  const [left, setLeft] = useState(WAIT_SECONDS);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const { data: counts } = useQuery({
    queryKey: ['reset', 'counts'],
    queryFn: () => dataCounts(app.ctx.db),
  });
  const { data: raw } = useQuery({
    queryKey: ['reset', 'settings'],
    queryFn: () => getAllSettings(app.ctx.db),
  });
  const backupFolder = raw ? parseBackupState(raw).dir : null;
  const pinState = raw ? parsePinState(raw) : null;
  // A backup first is on by default whenever there is a folder to put it in.
  const [backupFirst, setBackupFirst] = useState<boolean | null>(null);
  const wantsBackup = backupFirst ?? !!backupFolder;
  const wordOk = WORDS.some((w) => typed.trim().toUpperCase() === w.toUpperCase());

  // Layer 3: the button unlocks only after the wait.
  useEffect(() => {
    if (step !== 3 || left <= 0) return;
    const timer = window.setTimeout(() => setLeft((s) => s - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [step, left]);

  const run = async () => {
    setError('');
    setBusy(true);
    try {
      if (pinState && !(await verifyPin(toEnglishDigits(pin), pinState.hash, pinState.salt))) {
        setError('reset.wrongPin');
        return;
      }
      if (wantsBackup) {
        try {
          await backupNow(app);
        } catch {
          // Without the backup that was asked for, nothing is erased.
          setError('reset.backupFailed');
          return;
        }
      }
      // Leave the cloud account and stop the phone bridge; both are best effort.
      await currentSyncManager()
        ?.signOut()
        .catch(() => undefined);
      await stopBridge().catch(() => undefined);
      await resetApp();
      try {
        window.localStorage.clear();
        window.sessionStorage.clear();
      } catch {
        // Storage may be unavailable; the database is already empty.
      }
      window.location.reload();
    } catch {
      setError('reset.failed');
    } finally {
      setBusy(false);
    }
  };

  const layer = (
    <p className="mb-4 text-sm font-medium text-danger">
      {t('reset.layer', { step: num(step), total: num(3) })}
    </p>
  );

  if (step === 1) {
    const rows: [string, number][] = counts
      ? [
          ['reset.products', counts.products],
          ['reset.customers', counts.customers],
          ['reset.companies', counts.companies],
          ['reset.sales', counts.sales],
          ['reset.purchases', counts.purchases],
          ['reset.services', counts.serviceEntries],
        ]
      : [];
    return (
      <div>
        {layer}
        <div className="flex items-start gap-3">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-danger/10 text-danger">
            <TriangleAlert className="size-6" aria-hidden />
          </span>
          <div>
            <p className="text-lg font-semibold">{t('reset.warnTitle')}</p>
            <p className="mt-1 text-muted">{t('reset.warnBody')}</p>
          </div>
        </div>
        <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-1 rounded-lg bg-raised px-4 py-3">
          {rows.map(([label, value]) => (
            <div key={label} className="flex justify-between gap-3">
              <dt className="text-muted">{t(label)}</dt>
              <dd className="font-semibold tabular-nums">{num(value)}</dd>
            </div>
          ))}
        </dl>
        <ul className="mt-4 list-disc space-y-1 pl-5 text-sm text-muted">
          <li>{t('reset.keepsBackups')}</li>
          <li>{t('reset.keepsCloud')}</li>
        </ul>
        <FormActions>
          <Button variant="outline" autoFocus onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="danger" onClick={() => setStep(2)}>
            {t('reset.next')}
          </Button>
        </FormActions>
      </div>
    );
  }

  if (step === 2) {
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (wordOk) {
            setLeft(WAIT_SECONDS);
            setStep(3);
          }
        }}
      >
        {layer}
        <CheckField
          label={t('reset.backupFirst')}
          checked={wantsBackup}
          disabled={!backupFolder}
          onChange={(e) => setBackupFirst(e.target.checked)}
        />
        <p className="mt-1 mb-4 text-sm text-muted">
          {backupFolder ? t('reset.backupFirstHelp') : t('reset.noBackupFolder')}
        </p>
        {!wantsBackup && (
          <p className="mb-4 rounded-lg bg-danger/10 px-4 py-3 font-medium text-danger">
            {t('reset.noBackupWarn')}
          </p>
        )}
        <TextField
          autoFocus
          label={t('reset.typeLabel')}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          placeholder="RESET"
          spellCheck={false}
          hint={t('reset.typeHelp')}
        />
        <FormActions>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" variant="danger" disabled={!wordOk}>
            {t('reset.next')}
          </Button>
        </FormActions>
      </form>
    );
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (left <= 0 && !busy) void run();
      }}
    >
      {layer}
      <p className="text-lg font-semibold text-danger">{t('reset.finalTitle')}</p>
      <p className="mt-1 mb-4 text-muted">
        {t(wantsBackup ? 'reset.finalWithBackup' : 'reset.finalNoBackup')}
      </p>
      {pinState && (
        <TextField
          autoFocus
          type="password"
          inputMode="numeric"
          label={t('reset.pin')}
          value={pin}
          onChange={(e) => setPin(e.target.value)}
        />
      )}
      {error && <p className="mt-3 rounded-lg bg-danger/10 px-4 py-3 text-danger">{t(error)}</p>}
      <FormActions>
        <Button variant="outline" autoFocus={!pinState} onClick={onClose} disabled={busy}>
          {t('common.cancel')}
        </Button>
        <Button
          type="submit"
          variant="danger"
          disabled={left > 0 || busy || (!!pinState && !pin.trim())}
        >
          {busy
            ? t('reset.working')
            : left > 0
              ? t('reset.wait', { seconds: num(left) })
              : t('reset.confirm')}
        </Button>
      </FormActions>
    </form>
  );
}

/** Settings → about: the one place where everything on this computer can be erased. */
export function ResetCard() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <section className="rounded-xl border-2 border-danger/50 bg-danger/5 p-6">
      <h2 className="flex items-center gap-2 text-lg font-semibold text-danger">
        <Skull className="size-5" aria-hidden />
        {t('reset.zone')}
      </h2>
      <div className="mt-3 flex flex-wrap items-center gap-4">
        <div className="min-w-0 flex-1">
          <p className="font-medium">{t('reset.title')}</p>
          <p className="text-muted">{t('reset.help')}</p>
        </div>
        <Button variant="danger" onClick={() => setOpen(true)}>
          {t('reset.title')}
        </Button>
      </div>
      <FormDialog open={open} onOpenChange={setOpen} title={t('reset.title')}>
        {/* Mounted only while open, so every opening starts again at the first layer. */}
        {open && <Steps onClose={() => setOpen(false)} />}
      </FormDialog>
    </section>
  );
}
