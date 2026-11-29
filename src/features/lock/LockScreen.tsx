import { Lock } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useApp } from '@/app/appContext';
import { Button } from '@/components/ui/button';
import { APP_NAME, APP_NAME_BN } from '@/config/app';
import { verifyPin } from '@/domain/pin';
import type { PinState } from './pinState';

/** Covers the whole app until the right PIN is typed. */
export function LockScreen({ pin, onUnlock }: { pin: PinState; onUnlock: () => void }) {
  const { t, i18n } = useTranslation();
  const { dataDir } = useApp();
  const [value, setValue] = useState('');
  const [wrong, setWrong] = useState(false);
  const [checking, setChecking] = useState(false);
  const [help, setHelp] = useState(false);
  const [tries, setTries] = useState(0);
  const [waiting, setWaiting] = useState(false);
  const cover = useRef<HTMLDivElement>(null);

  // The app keeps running underneath. While locked, nothing under this screen may be clicked,
  // focused or reached by a keyboard shortcut (Ctrl+S would save the cart, F2 would navigate).
  useEffect(() => {
    const me = cover.current;
    if (!me) return;
    const frozen: Element[] = [];
    const freeze = (el: Element) => {
      if (el === me || el.contains(me) || el.hasAttribute('inert')) return;
      el.setAttribute('inert', '');
      frozen.push(el);
    };
    // Its own siblings (the app) and everything else on the page (open form windows).
    for (const el of Array.from(me.parentElement?.children ?? [])) freeze(el);
    for (const el of Array.from(document.body.children)) freeze(el);
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof Node && me.contains(e.target)) return;
      e.stopImmediatePropagation();
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey, true);
    me.querySelector('input')?.focus();
    return () => {
      window.removeEventListener('keydown', onKey, true);
      for (const el of frozen) el.removeAttribute('inert');
    };
  }, []);

  const submit = async () => {
    if (checking || waiting || !value) return;
    setChecking(true);
    const ok = await verifyPin(value, pin.hash, pin.salt);
    setChecking(false);
    if (ok) onUnlock();
    else {
      setWrong(true);
      setValue('');
      // Guessing gets slower: after three wrong tries each one costs a longer wait.
      const n = tries + 1;
      setTries(n);
      if (n >= 3) {
        setWaiting(true);
        window.setTimeout(() => setWaiting(false), Math.min(60, 2 ** (n - 2)) * 1000);
      }
    }
  };

  return (
    <div
      ref={cover}
      // Keys typed here stop here: the shortcuts of the app underneath never see them.
      onKeyDown={(e) => e.stopPropagation()}
      className="pointer-events-auto fixed inset-0 z-[100] flex items-center justify-center bg-sidebar p-6"
    >
      <form
        className="w-full max-w-sm rounded-2xl border border-line bg-surface p-8 text-center shadow-xl"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Lock className="mx-auto size-10 text-accent" aria-hidden />
        <h1 className="mt-3 text-xl font-semibold">
          {i18n.language === 'bn' ? APP_NAME_BN : APP_NAME}
        </h1>
        <label htmlFor="lock-pin" className="mt-1 block text-muted">
          {t('pin.enter')}
        </label>
        <input
          id="lock-pin"
          type="password"
          inputMode="numeric"
          autoFocus
          autoComplete="off"
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setWrong(false);
          }}
          className="mt-4 h-14 w-full rounded-xl border border-line-strong bg-surface text-center text-2xl tracking-[0.5em]"
        />
        {wrong && (
          <p role="alert" className="mt-2 text-danger">
            {t('pin.wrong')}
            {waiting && ` ${t('pin.wait')}`}
          </p>
        )}
        <Button
          type="submit"
          className="mt-4 h-12 w-full text-lg"
          disabled={checking || waiting || !value}
        >
          {t('pin.unlock')}
        </Button>
        <button
          type="button"
          className="mt-4 text-sm text-muted underline"
          onClick={() => setHelp((h) => !h)}
        >
          {t('pin.forgot')}
        </button>
        {help && (
          <p className="mt-3 rounded-lg bg-raised p-3 text-left text-sm text-muted">
            {t('pin.forgotHelp')}
            <span className="mt-2 block break-all text-ink">{dataDir}</span>
          </p>
        )}
      </form>
    </div>
  );
}
