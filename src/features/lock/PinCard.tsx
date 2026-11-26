import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useApp } from '@/app/appContext';
import { useSettings } from '@/app/settingsContext';
import { Button } from '@/components/ui/button';
import { SelectField, TextField } from '@/components/ui/field';
import { setSettings } from '@/db/repos/settingsRepo';
import { withDigits } from '@/domain/digits';
import { hashPin, normalisePin, verifyPin } from '@/domain/pin';
import { usePinState } from './pinState';

const IDLE_CHOICES = [5, 10, 30, 60];

/** Settings → পিন লক: set, change or remove the PIN of this computer. */
export function PinCard() {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { settings } = useSettings();
  const queryClient = useQueryClient();
  const { data: pin } = usePinState();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | null>(null);

  const done = async (values: Record<string, string>, message: string) => {
    await setSettings(ctx.db, values);
    await queryClient.invalidateQueries({ queryKey: ['pin-state'] });
    setCurrent('');
    setNext('');
    setAgain('');
    setError(null);
    toast.success(t(message));
  };

  const checkCurrent = async () => {
    if (!pin) return true;
    if (await verifyPin(current, pin.hash, pin.salt)) return true;
    setError('pin.wrong');
    return false;
  };

  const save = async () => {
    const value = normalisePin(next);
    if (!value) return setError('pin.rule');
    if (normalisePin(again) !== value) return setError('pin.mismatch');
    if (!(await checkCurrent())) return;
    const { hash, salt } = await hashPin(value);
    await done({ pin_hash: hash, pin_salt: salt }, 'pin.saved');
  };

  const remove = async () => {
    if (!(await checkCurrent())) return;
    await done({ pin_hash: '', pin_salt: '' }, 'pin.removed');
  };

  const field = (value: string, onChange: (v: string) => void) => ({
    type: 'password' as const,
    inputMode: 'numeric' as const,
    value,
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
      onChange(e.target.value);
      setError(null);
    },
  });

  return (
    <section className="rounded-xl border border-line bg-surface p-6 shadow-card">
      <h2 className="text-lg font-semibold">{t('pin.title')}</h2>
      <p className="text-sm text-muted">{t(pin ? 'pin.isOn' : 'pin.isOff')}</p>
      <form
        className="mt-4 grid grid-cols-4 items-start gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {pin && <TextField label={t('pin.current')} {...field(current, setCurrent)} />}
        <TextField
          label={t(pin ? 'pin.new' : 'pin.set')}
          hint={t('pin.rule')}
          {...field(next, setNext)}
        />
        <TextField label={t('pin.again')} {...field(again, setAgain)} />
        {pin && (
          <SelectField
            label={t('pin.idle')}
            value={pin.idleMinutes}
            onChange={(e) => void done({ pin_idle_minutes: e.target.value }, 'common.saved')}
          >
            {[...new Set([...IDLE_CHOICES, pin.idleMinutes])]
              .sort((a, b) => a - b)
              .map((m) => (
                <option key={m} value={m}>
                  {t('pin.idleMinutes', { count: withDigits(String(m), settings.digits) })}
                </option>
              ))}
          </SelectField>
        )}
        {error && (
          <p role="alert" className="col-span-4 text-danger">
            {t(error)}
          </p>
        )}
        <div className="col-span-4 flex justify-end gap-3">
          {pin && (
            <Button
              variant="outline"
              className="text-danger"
              disabled={!current}
              onClick={() => void remove()}
            >
              {t('pin.remove')}
            </Button>
          )}
          <Button type="submit" disabled={!next || !again}>
            {t(pin ? 'pin.change' : 'pin.turnOn')}
          </Button>
        </div>
      </form>
    </section>
  );
}
