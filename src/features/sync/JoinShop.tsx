import { open } from '@tauri-apps/plugin-dialog';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useSettings } from '@/app/settingsContext';
import { BackupError, restoreBackup, validateBackup } from '@/backup/backup';
import { Button } from '@/components/ui/button';
import { FormActions, FormDialog } from '@/components/ui/dialog';
import { TextField } from '@/components/ui/field';
import { tauriDb } from '@/db/client';
import { adoptNewIdentity } from '@/db/repos/deviceRepo';
import { countSales } from '@/db/repos/salesRepo';
import { getAllSettings, setSettings } from '@/db/repos/settingsRepo';
import { getSyncState } from '@/db/repos/syncRepo';
import { withDigits } from '@/domain/digits';
import { Hlc } from '@/domain/hlc';
import { parseFirebaseConfig } from '@/sync/config';
import { pull, push, QuotaReached } from '@/sync/engine';
import { FirebaseLink, toSyncError } from '@/sync/firebase';

/** "Download everything" was chosen on a computer that already has sales of its own. */
class NotEmpty extends Error {}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Name for this computer, typed earlier in the setup. */
  deviceName: string;
}

function Body({ deviceName, onClose }: { deviceName: string; onClose: () => void }) {
  const { t } = useTranslation();
  const { settings } = useSettings();
  const [link] = useState(() => new FirebaseLink());
  const [config, setConfig] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [signedIn, setSignedIn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);

  const fail = (e: unknown) => {
    const key =
      e instanceof BackupError
        ? `backup.error.${e.code}`
        : e instanceof NotEmpty
          ? 'join.notEmpty'
          : e instanceof QuotaReached
            ? 'sync.error.quota'
            : `sync.error.${toSyncError(e).code}`;
    toast.error(t(key));
    setBusy(false);
    setProgress(null);
  };

  const signIn = async () => {
    const parsed = parseFirebaseConfig(config);
    if (!parsed) return void toast.error(t('sync.error.badConfig'));
    setBusy(true);
    try {
      await link.connect(parsed);
      await link.signIn(email, password);
      await link.testConnection();
      setSignedIn(true);
      setBusy(false);
    } catch (e) {
      fail(e);
    }
  };

  /** Downloads what is missing, gives this computer its own identity, and restarts the app. */
  const finish = async (wanted: 'restored' | 'fresh') => {
    const db = tauriDb;
    // A backup restored by an earlier try that did not finish is still in the database:
    // it must be treated as restored, whichever button was pressed this time.
    const restoredEarlier = !!(await getAllSettings(db)).join_pending;
    const mode = restoredEarlier ? 'restored' : wanted;
    // "Download everything" is only for an empty computer: it drops this computer's own row.
    if (mode === 'fresh' && (await countSales(db)) > 0) throw new NotEmpty();
    const state = await getSyncState(db);
    // A throw-away clock: the real one is created with the new identity on restart.
    const clock = new Hlc('join', null);
    if (state.hlc_last) clock.receive(state.hlc_last);
    setProgress(t('join.downloading'));
    const got = await pull({ db, clock, remote: link.remote(), now: Date.now });
    setProgress(t('join.downloaded', { count: withDigits(String(got.fetched), settings.digits) }));
    const me = await adoptNewIdentity(db, deviceName.trim() || t('app.defaultDeviceName'), mode);
    await setSettings(db, {
      firebase_config: JSON.stringify(parseFirebaseConfig(config)),
      sync_enabled: '1',
      onboarding_done: '1',
      join_pending: '',
    });
    try {
      // Tell the cloud about this computer's letter straight away, so the next computer that
      // joins cannot pick the same one. If it fails, the normal sync sends it a minute later.
      await push({ db, clock: me.ctx.clock, remote: link.remote(), now: Date.now });
    } catch (e) {
      console.error(e);
    }
    window.location.reload();
  };

  const fromBackup = async () => {
    const file = await open({
      multiple: false,
      filters: [{ name: t('term.backup'), extensions: ['db'] }],
    });
    if (typeof file !== 'string') return;
    setBusy(true);
    try {
      const info = await validateBackup(file);
      if (!info.ok) throw new BackupError('damaged');
      setProgress(t('join.restoring'));
      await restoreBackup(file);
      // From here on the database is a copy of the first computer. Until the join is finished
      // the app must not start as that computer: the next start shows the setup again and
      // gives this computer its own identity first (see bootstrap).
      await setSettings(tauriDb, { onboarding_done: '0', join_pending: 'restored' });
      await finish('restored');
    } catch (e) {
      fail(e);
    }
  };
  const fullDownload = async () => {
    setBusy(true);
    try {
      await finish('fresh');
    } catch (e) {
      fail(e);
    }
  };

  if (!signedIn) {
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void signIn();
        }}
      >
        <p className="mb-4 text-muted">{t('join.help')}</p>
        <label htmlFor="join-config" className="mb-1 block text-sm font-medium text-muted">
          {t('sync.config')}
        </label>
        <textarea
          id="join-config"
          rows={5}
          value={config}
          onChange={(e) => setConfig(e.target.value)}
          spellCheck={false}
          className="w-full rounded-lg border border-line-strong bg-surface px-3 py-2 font-mono text-sm"
        />
        <p className="mt-1 text-sm text-subtle">{t('join.configHint')}</p>
        <div className="mt-4 grid grid-cols-2 gap-4">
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
        </div>
        <FormActions>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" disabled={busy || !config.trim() || !email.trim() || !password}>
            {t('sync.signIn')}
          </Button>
        </FormActions>
      </form>
    );
  }

  return (
    <div>
      <p className="text-muted">{t('join.chooseHelp')}</p>
      <div className="mt-4 grid grid-cols-2 gap-4">
        <div className="rounded-lg border border-accent bg-selected p-4">
          <p className="font-semibold">{t('join.backupTitle')}</p>
          <p className="mt-1 text-sm text-muted">{t('join.backupHelp')}</p>
          <Button className="mt-3" disabled={busy} onClick={() => void fromBackup()}>
            {t('restore.choose')}
          </Button>
        </div>
        <div className="rounded-lg border border-line p-4">
          <p className="font-semibold">{t('join.fullTitle')}</p>
          <p className="mt-1 text-sm text-muted">{t('join.fullHelp')}</p>
          <Button
            variant="outline"
            className="mt-3"
            disabled={busy}
            onClick={() => void fullDownload()}
          >
            {t('join.fullStart')}
          </Button>
        </div>
      </div>
      {progress && (
        <p role="status" className="mt-4 rounded-lg bg-raised px-4 py-3 text-center">
          {progress}
        </p>
      )}
    </div>
  );
}

/** Setup → "আগের দোকানের সাথে যুক্ত করুন": make this computer a second device of an existing shop. */
export function JoinShopDialog({ open: isOpen, onOpenChange, deviceName }: Props) {
  const { t } = useTranslation();
  return (
    <FormDialog open={isOpen} onOpenChange={onOpenChange} title={t('join.title')} wide>
      {isOpen && <Body deviceName={deviceName} onClose={() => onOpenChange(false)} />}
    </FormDialog>
  );
}
