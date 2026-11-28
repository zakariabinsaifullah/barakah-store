import { TriangleAlert } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toEnglishDigits } from '@/domain/digits';
import { Button } from './ui/button';
import { FormActions, FormDialog } from './ui/dialog';
import { TextField } from './ui/field';

/** What has to be typed in the second step. Either spelling is accepted. */
const WORDS = ['DELETE', 'ডিলিট'];

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  /** What will happen, in plain words. */
  description: ReactNode;
  /** The thing being removed, shown in bold so the right one is checked. */
  name?: string | null;
  /** Label of the last button; "ডিলিট" unless this is a cancel/void. */
  confirmLabel?: string;
  /** Extra fields for the last step, such as a reason. */
  children?: ReactNode;
  onConfirm: () => void;
}

function Steps({
  description,
  name,
  confirmLabel,
  children,
  onConfirm,
  onClose,
}: Omit<Props, 'open' | 'onOpenChange' | 'title'> & { onClose: () => void }) {
  const { t } = useTranslation();
  const [step, setStep] = useState<1 | 2>(1);
  const [typed, setTyped] = useState('');
  const matches = WORDS.some(
    (w) => toEnglishDigits(typed).trim().toUpperCase() === w.toUpperCase(),
  );

  if (step === 1) {
    return (
      <div>
        <div className="flex items-start gap-3">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-danger/10 text-danger">
            <TriangleAlert className="size-6" aria-hidden />
          </span>
          <div className="min-w-0">
            {name && <p className="text-lg font-semibold break-words">{name}</p>}
            <div className="mt-1 text-muted">{description}</div>
          </div>
        </div>
        <FormActions>
          <Button variant="outline" autoFocus onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="danger" onClick={() => setStep(2)}>
            {t('delete.next')}
          </Button>
        </FormActions>
      </div>
    );
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!matches) return;
        onConfirm();
        onClose();
      }}
    >
      {name && <p className="mb-3 text-lg font-semibold break-words">{name}</p>}
      <p className="mb-3 text-muted">{t('delete.typeHelp')}</p>
      <TextField
        autoFocus
        label={t('delete.typeLabel')}
        value={typed}
        onChange={(e) => setTyped(e.target.value)}
        placeholder="DELETE"
        spellCheck={false}
      />
      {children && <div className="mt-4">{children}</div>}
      <FormActions>
        <Button variant="outline" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" variant="danger" disabled={!matches}>
          {confirmLabel ?? t('common.delete')}
        </Button>
      </FormActions>
    </form>
  );
}

/**
 * Two steps before anything is removed or cancelled: first a plain question, then the word
 * DELETE (or ডিলিট) has to be typed. Nothing happens until both are done.
 */
export function DeleteDialog({ open, onOpenChange, title, ...rest }: Props) {
  return (
    <FormDialog open={open} onOpenChange={onOpenChange} title={title}>
      {/* Mounted only while open, so every opening starts again at step one. */}
      {open && <Steps {...rest} onClose={() => onOpenChange(false)} />}
    </FormDialog>
  );
}
