import { useQuery } from '@tanstack/react-query';
import { getVersion } from '@tauri-apps/api/app';
import { Check } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useApp } from '@/app/appContext';
import { useSettings } from '@/app/settingsContext';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Button } from '@/components/ui/button';
import {
  DEFAULT_DISPLAY,
  type DisplaySettings,
  FONT_CHOICES,
  FONT_FAMILY,
  FONT_SIZES,
  HIJRI_OFFSETS,
  type FontChoice,
  type FontSize,
} from '@/config/settings';
import { getDevice } from '@/db/repos/deviceRepo';
import { withDigits } from '@/domain/digits';
import { formatTaka } from '@/domain/money';
import { formatQty } from '@/domain/qty';
import { cn } from '@/lib/cn';
import { BackupCard } from '../backup/BackupCard';
import { PinCard } from '../lock/PinCard';
import { SyncCard } from '../sync/SyncCard';
import { UpdateCard } from '../update/UpdateCard';
import { ImportCard } from '../import/ImportCard';
import { LicensesCard } from './LicensesCard';
import { NotifyCard } from './NotifyCard';
import { SaleSettingsCard, ShopCard } from './ShopSettings';

const FONT_LABEL: Record<FontChoice, string> = {
  'noto-sans': 'settings.fontNotoSans',
  'hind-siliguri': 'settings.fontHindSiliguri',
  'noto-serif': 'settings.fontNotoSerif',
  system: 'settings.fontSystem',
};

const SIZE_LABEL: Record<FontSize, string> = {
  14: 'settings.sizeSmall',
  15: 'settings.sizeMedium',
  16: 'settings.sizeNormal',
  18: 'settings.sizeLarge',
  20: 'settings.sizeXLarge',
};

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-line bg-surface p-6 shadow-card">
      <h2 className="text-lg font-semibold">{title}</h2>
      <div className="mt-4 space-y-5">{children}</div>
    </section>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <p className="mb-2 text-sm font-medium text-muted">{label}</p>
      {children}
    </div>
  );
}

/** A big choice button; the chosen one is clearly marked. */
function Choice({
  selected,
  onSelect,
  children,
  className,
  style,
}: {
  selected: boolean;
  onSelect: () => void;
  children: ReactNode;
  className?: string;
  style?: React.CSSProperties;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      style={style}
      className={cn(
        'relative min-h-10 rounded-lg border px-4 py-2 text-left transition-colors',
        selected
          ? 'border-accent bg-selected pr-10 font-medium ring-1 ring-accent'
          : 'border-line-strong bg-surface hover:bg-raised',
        className,
      )}
    >
      {children}
      {selected && <Check className="absolute top-3 right-3 size-4 text-accent" aria-hidden />}
    </button>
  );
}

export function SettingsPage() {
  const { t } = useTranslation();
  const { settings, update } = useSettings();
  const { ctx, deviceCode, dataDir } = useApp();
  const [confirmReset, setConfirmReset] = useState(false);

  const device = useQuery({
    queryKey: ['device', ctx.deviceId],
    queryFn: () => getDevice(ctx.db, ctx.deviceId),
  });
  const version = useQuery({ queryKey: ['app-version'], queryFn: getVersion, staleTime: Infinity });

  const change = (patch: Partial<DisplaySettings>, doneKey?: string) => {
    update(patch)
      .then(() => doneKey && toast.success(t(doneKey)))
      .catch(() => toast.error(t('common.saveFailed')));
  };

  // "নাপা ৫০০ মি.গ্রা. — ১০ পাতা — ৳১,২০০", built by the real formatters.
  const preview = [
    t('settings.previewProduct', { strength: withDigits('500', settings.digits) }),
    formatQty(
      100,
      { unitsPerPack: 10, baseLabel: t('units.pcs'), packLabel: t('units.strip') },
      settings.digits,
    ),
    formatTaka(120000, settings.digits),
  ].join(' — ');

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-semibold">{t('settings.title')}</h1>

      <Card title={t('settings.display')}>
        <Field label={t('settings.theme')}>
          <div className="flex flex-wrap gap-3">
            <Choice
              selected={settings.theme === 'light'}
              onSelect={() => change({ theme: 'light' })}
            >
              {t('settings.themeLight')}
            </Choice>
            <Choice selected={settings.theme === 'dark'} onSelect={() => change({ theme: 'dark' })}>
              {t('settings.themeDark')}
            </Choice>
          </div>
        </Field>

        <Field label={t('settings.language')}>
          <div className="flex flex-wrap gap-3">
            <Choice
              selected={settings.language === 'bn'}
              onSelect={() => change({ language: 'bn' })}
            >
              {t('settings.languageBn')}
            </Choice>
            <Choice
              selected={settings.language === 'en'}
              onSelect={() => change({ language: 'en' })}
            >
              {t('settings.languageEn')}
            </Choice>
          </div>
        </Field>

        <Field label={t('settings.font')}>
          <div className="grid grid-cols-2 gap-3">
            {FONT_CHOICES.map((font) => (
              <Choice
                key={font}
                selected={settings.font === font}
                onSelect={() => change({ font })}
                style={{ fontFamily: FONT_FAMILY[font] }}
              >
                <span className="block text-sm text-muted">{t(FONT_LABEL[font])}</span>
                <span className="block text-lg">{preview}</span>
              </Choice>
            ))}
          </div>
        </Field>

        <Field label={t('settings.fontSize')}>
          <div className="flex flex-wrap gap-3">
            {FONT_SIZES.map((size) => (
              <Choice
                key={size}
                selected={settings.fontSize === size}
                onSelect={() => change({ fontSize: size })}
              >
                <span style={{ fontSize: `${size}px` }}>{t(SIZE_LABEL[size])}</span>
              </Choice>
            ))}
          </div>
        </Field>

        <Field label={t('settings.digits')}>
          <div className="flex flex-wrap gap-3">
            <Choice selected={settings.digits === 'bn'} onSelect={() => change({ digits: 'bn' })}>
              {t('settings.digitsBn')}
            </Choice>
            <Choice selected={settings.digits === 'en'} onSelect={() => change({ digits: 'en' })}>
              {t('settings.digitsEn')}
            </Choice>
          </div>
        </Field>

        <Field label={t('settings.hijriOffset')}>
          <div className="flex flex-wrap items-center gap-3">
            {HIJRI_OFFSETS.map((n) => (
              <Choice
                key={n}
                selected={settings.hijriOffset === n}
                onSelect={() => change({ hijriOffset: n })}
              >
                {n === 0
                  ? t('settings.hijriNone')
                  : t(n < 0 ? 'settings.hijriBack' : 'settings.hijriForward', {
                      count: withDigits(String(Math.abs(n)), settings.digits),
                    })}
              </Choice>
            ))}
          </div>
          <p className="mt-2 text-sm text-subtle">{t('settings.hijriHint')}</p>
        </Field>

        <div className="flex justify-end">
          <Button variant="outline" onClick={() => setConfirmReset(true)}>
            {t('settings.reset')}
          </Button>
        </div>
      </Card>

      <BackupCard />
      <SyncCard />
      <ShopCard />
      <SaleSettingsCard />
      <NotifyCard />
      <LicensesCard />
      <ImportCard />
      <PinCard />
      <UpdateCard />

      <Card title={t('settings.device')}>
        <dl className="grid grid-cols-[12rem_1fr] gap-y-2">
          <dt className="text-muted">{t('settings.deviceName')}</dt>
          <dd>{device.data?.name ?? '—'}</dd>
          <dt className="text-muted">{t('settings.deviceCode')}</dt>
          <dd>{deviceCode}</dd>
        </dl>
      </Card>

      <Card title={t('settings.about')}>
        <dl className="grid grid-cols-[12rem_1fr] gap-y-2">
          <dt className="text-muted">{t('settings.version')}</dt>
          <dd>{version.data ? withDigits(version.data, settings.digits) : '—'}</dd>
          <dt className="text-muted">{t('settings.dataFolder')}</dt>
          <dd className="break-all">{dataDir}</dd>
        </dl>
      </Card>

      <ConfirmDialog
        open={confirmReset}
        onOpenChange={setConfirmReset}
        title={t('settings.resetConfirmTitle')}
        description={t('settings.resetConfirmBody')}
        onConfirm={() => change(DEFAULT_DISPLAY, 'settings.resetDone')}
      />
    </div>
  );
}
