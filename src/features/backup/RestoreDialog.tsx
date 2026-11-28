import { open } from '@tauri-apps/plugin-dialog';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useSettings } from '@/app/settingsContext';
import { BackupError, type BackupValidation, restoreBackup, validateBackup } from '@/backup/backup';
import { Button } from '@/components/ui/button';
import { FormActions, FormDialog } from '@/components/ui/dialog';
import { TextField } from '@/components/ui/field';
import { dhakaDateOf, formatDate } from '@/domain/dates';
import { withDigits } from '@/domain/digits';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Folder to start the file picker in. */
  startDir?: string | null;
}

function Body({ startDir, onClose }: { startDir?: string | null; onClose: () => void }) {
  const { t } = useTranslation();
  const { settings } = useSettings();
  const [path, setPath] = useState<string | null>(null);
  const [info, setInfo] = useState<BackupValidation | null>(null);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  // An English word in both languages: typing Bangla is slow on a shop PC.
  const word = 'BACKUP';
  const num = (n: number) => withDigits(String(n), settings.digits);

  const choose = async () => {
    const picked = await open({
      multiple: false,
      defaultPath: startDir ?? undefined,
      filters: [{ name: t('term.backup'), extensions: ['db'] }],
    });
    if (typeof picked !== 'string') return;
    setTyped('');
    try {
      setInfo(await validateBackup(picked));
      setPath(picked);
    } catch {
      setInfo({
        ok: false,
        schema_version: null,
        shop_name: null,
        created_at: null,
        products: 0,
        customers: 0,
        sales: 0,
      });
      setPath(picked);
    }
  };

  const restore = async () => {
    if (!path) return;
    setBusy(true);
    try {
      await restoreBackup(path);
      // Start again from the restored data.
      window.location.reload();
    } catch (e) {
      toast.error(t(`backup.error.${e instanceof BackupError ? e.code : 'failed'}`));
      setBusy(false);
    }
  };

  return (
    <div>
      <p className="text-muted">{t('restore.help')}</p>
      <div className="mt-4 flex items-center gap-3">
        <Button variant="outline" onClick={() => void choose()}>
          {t('restore.choose')}
        </Button>
        <span className="min-w-0 flex-1 text-sm break-all text-muted">{path ?? ''}</span>
      </div>

      {info && !info.ok && (
        <p
          role="alert"
          className="mt-4 rounded-lg border border-danger/40 bg-danger/10 px-4 py-3 text-danger"
        >
          {t('backup.error.damaged')}
        </p>
      )}
      {info?.ok && (
        <>
          <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-2 rounded-lg bg-raised px-4 py-3">
            <dt className="text-muted">{t('shop.name')}</dt>
            <dd>{info.shop_name ?? '—'}</dd>
            <dt className="text-muted">{t('restore.madeOn')}</dt>
            <dd>
              {info.created_at
                ? `${formatDate(dhakaDateOf(info.created_at), settings.language, settings.digits)} · ${withDigits(info.created_at.slice(11, 16), settings.digits)}`
                : '—'}
            </dd>
            <dt className="text-muted">{t('term.products')}</dt>
            <dd>{num(info.products)}</dd>
            <dt className="text-muted">{t('term.customer')}</dt>
            <dd>{num(info.customers)}</dd>
            <dt className="text-muted">{t('term.sale')}</dt>
            <dd>{num(info.sales)}</dd>
          </dl>
          <p
            role="alert"
            className="mt-4 rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-warning"
          >
            {t('restore.warning')}
          </p>
          <TextField
            className="mt-4"
            label={t('restore.typeToConfirm', { word })}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
          />
        </>
      )}
      <FormActions>
        <Button variant="outline" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button
          variant="danger"
          disabled={!info?.ok || typed.trim().toUpperCase() !== word || busy}
          onClick={() => void restore()}
        >
          {t('restore.confirm')}
        </Button>
      </FormActions>
    </div>
  );
}

/** "ব্যাকআপ থেকে ফিরিয়ে আনুন": pick a file, check it, see what is inside, type to confirm. */
export function RestoreDialog({ open: isOpen, onOpenChange, startDir }: Props) {
  const { t } = useTranslation();
  return (
    <FormDialog open={isOpen} onOpenChange={onOpenChange} title={t('restore.title')}>
      {isOpen && <Body startDir={startDir} onClose={() => onOpenChange(false)} />}
    </FormDialog>
  );
}
