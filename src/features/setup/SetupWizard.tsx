import { open } from '@tauri-apps/plugin-dialog';
import { Check, FolderOpen } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useApp } from '@/app/appContext';
import { useSettings } from '@/app/settingsContext';
import { BackupError, checkBackupDir } from '@/backup/backup';
import { Button } from '@/components/ui/button';
import { TextField } from '@/components/ui/field';
import { APP_NAME_BN } from '@/config/app';
import { FONT_CHOICES, FONT_FAMILY, type FontChoice } from '@/config/settings';
import { renameDevice } from '@/db/repos/deviceRepo';
import { setSettings } from '@/db/repos/settingsRepo';
import { getShop, saveShop } from '@/db/repos/shopRepo';
import { withDigits } from '@/domain/digits';
import { hashPin, normalisePin } from '@/domain/pin';
import { cn } from '@/lib/cn';
import { RestoreDialog } from '../backup/RestoreDialog';
import { JoinShopDialog } from '../sync/JoinShop';

const FONT_LABEL: Record<FontChoice, string> = {
  'noto-sans': 'settings.fontNotoSans',
  'hind-siliguri': 'settings.fontHindSiliguri',
  'noto-serif': 'settings.fontNotoSerif',
  system: 'settings.fontSystem',
};
const STEPS = [
  'setup.stepLook',
  'setup.stepShop',
  'setup.stepDevice',
  'setup.stepBackup',
  'setup.stepPin',
];

function Choice({
  selected,
  onSelect,
  children,
  style,
}: {
  selected: boolean;
  onSelect: () => void;
  children: ReactNode;
  style?: React.CSSProperties;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      style={style}
      className={cn(
        'min-h-10 rounded-lg border px-4 py-2 text-left transition-colors',
        selected
          ? 'border-accent bg-selected font-medium ring-1 ring-accent'
          : 'border-line-strong hover:bg-raised',
      )}
    >
      {children}
    </button>
  );
}

/** First run: language and font, shop details, computer name, backup folder, optional PIN. */
export function SetupWizard({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation();
  const app = useApp();
  const { settings, update } = useSettings();
  const [step, setStep] = useState(0);
  const [shopName, setShopName] = useState(APP_NAME_BN);
  const [shopPhone, setShopPhone] = useState('');
  const [shopAddress, setShopAddress] = useState('');
  const [deviceName, setDeviceName] = useState(t('app.defaultDeviceName'));
  const [backupDir, setBackupDir] = useState<string | null>(null);
  const [pin, setPin] = useState('');
  const [pinAgain, setPinAgain] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [joining, setJoining] = useState(false);
  const last = step === STEPS.length - 1;

  const chooseFolder = async () => {
    const dir = await open({ directory: true });
    if (typeof dir !== 'string') return;
    try {
      checkBackupDir(dir, app.dataDir);
      setBackupDir(dir);
    } catch (e) {
      toast.error(t(`backup.error.${e instanceof BackupError ? e.code : 'failed'}`));
    }
  };

  const finish = async () => {
    let pinRows: Record<string, string> = {};
    if (pin || pinAgain) {
      const value = normalisePin(pin);
      if (!value) return setError('pin.rule');
      if (normalisePin(pinAgain) !== value) return setError('pin.mismatch');
      const { hash, salt } = await hashPin(value);
      pinRows = { pin_hash: hash, pin_salt: salt };
    }
    setSaving(true);
    try {
      const existing = await getShop(app.ctx.db);
      await saveShop(app.ctx, {
        owner_name: null,
        drug_license_no: null,
        trade_license_no: null,
        memo_footer: null,
        ...existing,
        name: shopName,
        phone: shopPhone || existing?.phone || null,
        address: shopAddress || existing?.address || null,
      });
      if (deviceName.trim()) await renameDevice(app.ctx, deviceName.trim());
      await setSettings(app.ctx.db, {
        ...(backupDir ? { backup_dir: backupDir } : {}),
        ...pinRows,
        onboarding_done: '1',
      });
      onDone();
    } catch (e) {
      console.error(e);
      toast.error(t('common.saveFailed'));
      setSaving(false);
    }
  };

  const next = () => {
    setError(null);
    if (step === 1 && !shopName.trim()) return setError('errors.required');
    if (last) void finish();
    else setStep((s) => s + 1);
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas p-6">
      <div className="w-full max-w-3xl rounded-2xl border border-line bg-surface p-8 shadow-xl">
        <ol className="mb-6 flex flex-wrap gap-2">
          {STEPS.map((label, i) => (
            <li
              key={label}
              aria-current={i === step ? 'step' : undefined}
              className={cn(
                'flex items-center gap-2 rounded-full border px-3 py-1 text-sm',
                i === step
                  ? 'border-primary bg-primary font-medium text-primary-fg'
                  : i < step
                    ? 'border-line text-success'
                    : 'border-line text-muted',
              )}
            >
              <span>
                {i < step ? (
                  <Check className="size-4" aria-hidden />
                ) : (
                  withDigits(String(i + 1), settings.digits)
                )}
              </span>
              <span>{t(label)}</span>
            </li>
          ))}
        </ol>

        {step === 0 && (
          <div className="space-y-5">
            <h1 className="text-2xl font-semibold">{t('setup.lookTitle')}</h1>
            <div className="flex gap-3">
              <Choice
                selected={settings.language === 'bn'}
                onSelect={() => void update({ language: 'bn' })}
              >
                {t('settings.languageBn')}
              </Choice>
              <Choice
                selected={settings.language === 'en'}
                onSelect={() => void update({ language: 'en' })}
              >
                {t('settings.languageEn')}
              </Choice>
            </div>
            <div className="grid grid-cols-2 gap-3">
              {FONT_CHOICES.map((font) => (
                <Choice
                  key={font}
                  selected={settings.font === font}
                  onSelect={() => void update({ font })}
                  style={{ fontFamily: FONT_FAMILY[font] }}
                >
                  <span className="block text-sm text-muted">{t(FONT_LABEL[font])}</span>
                  <span className="block text-lg">{t('setup.fontPreview')}</span>
                </Choice>
              ))}
            </div>
          </div>
        )}

        {step === 1 && (
          <div className="space-y-4">
            <h1 className="text-2xl font-semibold">{t('shop.title')}</h1>
            <p className="text-muted">{t('shop.help')}</p>
            <TextField
              label={t('shop.name')}
              required
              autoFocus
              value={shopName}
              onChange={(e) => setShopName(e.target.value)}
            />
            <TextField
              label={t('shop.phone')}
              inputMode="tel"
              value={shopPhone}
              onChange={(e) => setShopPhone(e.target.value)}
            />
            <TextField
              label={t('shop.address')}
              value={shopAddress}
              onChange={(e) => setShopAddress(e.target.value)}
            />
          </div>
        )}

        {step === 2 && (
          <div className="space-y-4">
            <h1 className="text-2xl font-semibold">{t('setup.deviceTitle')}</h1>
            <p className="text-muted">{t('setup.deviceHelp')}</p>
            <TextField
              label={t('settings.deviceName')}
              autoFocus
              value={deviceName}
              onChange={(e) => setDeviceName(e.target.value)}
            />
          </div>
        )}

        {step === 3 && (
          <div className="space-y-4">
            <h1 className="text-2xl font-semibold">{t('setup.backupTitle')}</h1>
            <p className="text-muted">{t('setup.backupHelp')}</p>
            <div className="flex items-center gap-3">
              <p
                className={cn(
                  'min-h-10 min-w-0 flex-1 rounded-lg border border-line-strong bg-raised px-3 py-2 break-all',
                  !backupDir && 'text-muted',
                )}
              >
                {backupDir ?? t('backup.noFolder')}
              </p>
              <Button variant="outline" onClick={() => void chooseFolder()}>
                <FolderOpen className="size-5" aria-hidden />
                {t('backup.chooseFolder')}
              </Button>
            </div>
            <p className="text-sm text-warning">{!backupDir && t('setup.backupLater')}</p>
          </div>
        )}

        {step === 4 && (
          <div className="space-y-4">
            <h1 className="text-2xl font-semibold">{t('setup.pinTitle')}</h1>
            <p className="text-muted">{t('setup.pinHelp')}</p>
            <div className="grid grid-cols-2 gap-4">
              <TextField
                label={t('pin.set')}
                type="password"
                inputMode="numeric"
                autoFocus
                hint={t('pin.rule')}
                value={pin}
                onChange={(e) => setPin(e.target.value)}
              />
              <TextField
                label={t('pin.again')}
                type="password"
                inputMode="numeric"
                value={pinAgain}
                onChange={(e) => setPinAgain(e.target.value)}
              />
            </div>
            <div className="rounded-lg bg-raised p-4">
              <p className="font-medium">{t('setup.existingTitle')}</p>
              <p className="text-sm text-muted">{t('setup.existingHelp')}</p>
              <div className="mt-3 flex flex-wrap gap-3">
                <Button variant="outline" onClick={() => setJoining(true)}>
                  {t('join.title')}
                </Button>
                <Button variant="outline" onClick={() => setRestoring(true)}>
                  {t('restore.title')}
                </Button>
              </div>
            </div>
          </div>
        )}

        {error && (
          <p role="alert" className="mt-4 text-danger">
            {t(error)}
          </p>
        )}
        <div className="mt-8 flex justify-between gap-3">
          <Button variant="outline" disabled={step === 0} onClick={() => setStep((s) => s - 1)}>
            {t('common.back')}
          </Button>
          <Button className="px-8" disabled={saving} onClick={next}>
            {t(last ? 'setup.finish' : 'setup.next')}
          </Button>
        </div>
      </div>
      <RestoreDialog open={restoring} onOpenChange={setRestoring} />
      <JoinShopDialog open={joining} onOpenChange={setJoining} deviceName={deviceName} />
    </div>
  );
}
