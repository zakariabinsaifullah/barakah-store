import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, TriangleAlert, UserCheck, Volume2, VolumeX } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useApp } from '@/app/appContext';
import { useSettings } from '@/app/settingsContext';
import { getSpeakNumbers, numberInfo, setSpeakNumbers } from '@/db/repos/numberCheckRepo';
import { toEnglishDigits, withDigits } from '@/domain/digits';
import { groupNumber, lastFour, spokenNumber } from '@/domain/numberSpeak';
import { normalisePhone } from '@/domain/phone';
import { cn } from '@/lib/cn';
import { Popover } from 'radix-ui';
import { QrImage } from './PhoneQr';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { FormActions, FormDialog } from './ui/dialog';
import { MoneyText } from './values';

/**
 * Reads a number aloud, digit by digit, with the computer's own voice (no internet).
 * A mobile number is always shown and read in English digits, whatever the app's digit
 * setting: that is how it is typed, printed on a SIM and dialled.
 */
export function useSpeaker() {
  const speak = useCallback((phone: string) => {
    const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined;
    if (!synth) return false;
    // Always English, digit by digit ("zero one seven…"), to match the English digits on
    // screen: what is heard and what is seen must be the same thing.
    const utterance = new SpeechSynthesisUtterance(spokenNumber(phone, 'en'));
    utterance.rate = 0.8;
    utterance.lang = 'en-US';
    synth.cancel();
    synth.speak(utterance);
    return true;
  }, []);
  const stop = useCallback(() => window.speechSynthesis?.cancel(), []);
  return { speak, stop };
}

/** The number in three large groups. Empty places show as dots until all eleven digits are in. */
export function BigNumber({
  phone,
  className,
  qr,
}: {
  phone: string;
  className?: string;
  /** Text for a QR the helper app can scan (see `dialQrText`); shown once the number is complete. */
  qr?: string | null;
}) {
  const { t } = useTranslation();
  const { settings } = useSettings();
  const valid = !!normalisePhone(phone);
  // Shown the way it will be saved: "+880 1712…" is displayed as 01712…, not as 880 1712….
  const digits = normalisePhone(phone) ?? toEnglishDigits(phone).replace(/\D/g, '');
  const padded = (digits + '···········').slice(0, Math.max(11, digits.length));
  return (
    <div
      className={cn(
        'rounded-xl border px-5 py-4',
        valid ? 'border-success/50 bg-success/5' : 'border-line bg-raised',
        valid && qr && 'flex items-center gap-5',
        className,
      )}
    >
      <div className="min-w-0 flex-1">
        <p
          aria-label={digits}
          className="flex flex-wrap items-baseline gap-x-5 font-bold tracking-wider tabular-nums"
        >
          {groupNumber(padded).map((group, i) => (
            <span
              key={i}
              className={cn(
                'text-5xl leading-tight',
                !digits.slice(i === 0 ? 0 : i === 1 ? 3 : 7) && 'text-subtle',
              )}
            >
              {group}
            </span>
          ))}
        </p>
        <p className={cn('mt-1 text-sm', valid ? 'font-medium text-success' : 'text-muted')}>
          {valid
            ? t('numberCheck.complete')
            : t('numberCheck.digits', {
                have: withDigits(String(Math.min(digits.length, 11)), settings.digits),
                need: withDigits('11', settings.digits),
              })}
        </p>
      </div>
      {valid && qr && (
        <Popover.Root>
          <Popover.Trigger
            title={t('dialQr.enlarge')}
            className="shrink-0 rounded-lg border border-line bg-white p-1 text-center hover:border-accent"
          >
            <QrImage text={qr} label={t('dialQr.title')} className="size-28" />
            <span className="block pb-0.5 text-xs font-medium text-muted">{t('dialQr.scan')}</span>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content
              sideOffset={8}
              collisionPadding={12}
              className="popup-fade z-50 w-80 rounded-xl border border-line bg-surface p-4 text-center shadow-xl"
            >
              <p className="font-semibold">{t('dialQr.title')}</p>
              <div className="mt-3 flex justify-center">
                <QrImage text={qr} label={t('dialQr.title')} className="size-64 rounded-lg" />
              </div>
              <p className="mt-3 text-sm text-muted">{t('dialQr.help')}</p>
              <Popover.Arrow className="fill-(--surface)" />
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      )}
    </div>
  );
}

interface CheckProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  phone: string;
  amount: number;
  /** What is about to happen: "রিচার্জ · গ্রামীণফোন", "সেন্ড মানি · বিকাশ". */
  what: string;
  service: 'recharge' | 'mfs';
  onConfirm: () => void;
}

function CheckBody({
  phone,
  amount,
  what,
  service,
  onConfirm,
  onClose,
}: Omit<CheckProps, 'open' | 'onOpenChange'> & { onClose: () => void }) {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { settings } = useSettings();
  const queryClient = useQueryClient();
  const { speak, stop } = useSpeaker();
  const [typed, setTyped] = useState('');
  const box = useRef<HTMLInputElement>(null);
  const ok = useRef<HTMLButtonElement>(null);

  // Always asked afresh: an answer remembered from a minute ago would not know about the
  // same amount sent to the same number since then.
  const { data: fresh, isFetching } = useQuery({
    queryKey: ['number-check', service, phone, amount],
    queryFn: () => numberInfo(ctx.db, { phone, amount, service }),
    gcTime: 0,
    staleTime: 0,
  });
  const info = isFetching ? undefined : fresh;
  const { data: voiceOn = true } = useQuery({
    queryKey: ['speak-numbers'],
    queryFn: () => getSpeakNumbers(ctx.db),
  });

  // Read it out once when the screen opens, and stop if it closes mid-sentence.
  const spoken = useRef(false);
  useEffect(() => {
    if (voiceOn && !spoken.current) {
      spoken.current = true;
      speak(phone);
    }
    return stop;
  }, [voiceOn, phone, speak, stop]);

  // A number never used before must have its last four digits typed again.
  const isNew = !!info && info.timesBefore <= 0 && !info.customerName;
  const needsTyping = isNew || !!info?.repeatedJustNow;
  const typedOk = toEnglishDigits(typed).replace(/\D/g, '') === lastFour(phone);
  const ready = !!info && (!needsTyping || typedOk);
  useEffect(() => {
    if (!info) return;
    (needsTyping ? box.current : ok.current)?.focus();
  }, [info, needsTyping]);

  const num = (v: string) => withDigits(v, settings.digits);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready) return;
        onClose();
        onConfirm();
      }}
    >
      <div className="flex items-center gap-3">
        <p className="flex-1 text-lg text-muted">{what}</p>
        <button
          type="button"
          title={t(voiceOn ? 'numberCheck.voiceOff' : 'numberCheck.voiceOn')}
          aria-label={t(voiceOn ? 'numberCheck.voiceOff' : 'numberCheck.voiceOn')}
          onClick={() => {
            if (voiceOn) stop();
            void setSpeakNumbers(ctx.db, !voiceOn).then(() =>
              queryClient.invalidateQueries({ queryKey: ['speak-numbers'] }),
            );
          }}
          className="flex size-10 items-center justify-center rounded-lg border border-line text-muted hover:bg-raised hover:text-ink"
        >
          {voiceOn ? (
            <Volume2 className="size-5" aria-hidden />
          ) : (
            <VolumeX className="size-5" aria-hidden />
          )}
        </button>
        <Button variant="outline" onClick={() => speak(phone)}>
          <Volume2 className="size-5" aria-hidden />
          {t('numberCheck.sayAgain')}
        </Button>
      </div>

      <p
        aria-label={phone}
        className="mt-4 flex flex-wrap items-baseline justify-center gap-x-6 rounded-xl bg-raised px-4 py-6 font-bold tracking-wider tabular-nums"
      >
        {groupNumber(phone).map((group, i) => (
          <span key={i} className="text-7xl leading-none">
            {group}
          </span>
        ))}
      </p>
      <p className="mt-4 text-center">
        <MoneyText paisa={amount} className="text-4xl font-bold" />
      </p>

      <div className="mt-4 space-y-2">
        {info?.customerName && (
          <p className="flex items-center gap-2 rounded-lg bg-success/10 px-4 py-2.5 font-medium text-success">
            <UserCheck className="size-5 shrink-0" aria-hidden />
            {t('numberCheck.known', { name: info.customerName })}
          </p>
        )}
        {info && info.timesBefore > 0 && (
          <p className="px-1 text-muted">
            {t('numberCheck.before', { count: num(String(info.timesBefore)) })}
          </p>
        )}
        {isNew && (
          <p className="flex items-center gap-2 px-1 font-medium text-warning">
            <Badge tone="warning">{t('numberCheck.newBadge')}</Badge>
            {t('numberCheck.newHelp')}
          </p>
        )}
        {info?.repeatedJustNow && (
          <p className="flex items-start gap-2 rounded-lg bg-danger/10 px-4 py-2.5 font-medium text-danger">
            <TriangleAlert className="mt-0.5 size-5 shrink-0" aria-hidden />
            {t('numberCheck.repeat')}
          </p>
        )}
      </div>

      {needsTyping && (
        <div className="mt-4">
          <label htmlFor="last-four" className="mb-1 block font-medium">
            {t('numberCheck.typeLast')}
          </label>
          <input
            id="last-four"
            ref={box}
            inputMode="numeric"
            autoComplete="off"
            maxLength={4}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            className={cn(
              'h-14 w-44 rounded-lg border bg-surface px-4 text-3xl font-bold tracking-[0.3em] tabular-nums',
              typed.length >= 4 && !typedOk
                ? 'border-danger text-danger'
                : typedOk
                  ? 'border-success'
                  : 'border-line-strong',
            )}
          />
          {typed.length >= 4 && !typedOk && (
            <p className="mt-1 text-danger">{t('numberCheck.lastWrong')}</p>
          )}
        </div>
      )}

      <FormActions>
        <Button variant="outline" onClick={onClose}>
          {t('numberCheck.fix')}
        </Button>
        <Button ref={ok} type="submit" className="h-12 px-6 text-lg" disabled={!ready}>
          <Check className="size-5" aria-hidden />
          {t('numberCheck.confirm')}
        </Button>
      </FormActions>
    </form>
  );
}

/**
 * The last look before money or load goes to a number: the number very large and read aloud,
 * the amount, what the shop knows about the number, and for a number never used before the
 * last four digits typed again. Enter confirms; Esc goes back to fix it.
 */
export function NumberCheckDialog({ open, onOpenChange, ...rest }: CheckProps) {
  const { t } = useTranslation();
  return (
    <FormDialog open={open} onOpenChange={onOpenChange} title={t('numberCheck.title')} wide>
      {open && <CheckBody {...rest} onClose={() => onOpenChange(false)} />}
    </FormDialog>
  );
}
