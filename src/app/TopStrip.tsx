import { Clock, MoonStar } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { banglaDate, banglaMonthName, hijriDate, hijriMonthName } from '@/domain/calendars';
import { formatDate, toDhakaIso } from '@/domain/dates';
import { withDigits } from '@/domain/digits';
import { useSettings } from './settingsContext';

// Thin gold lines either side of the Bismillah, fading away from it.
const ornament = 'hidden h-px w-16 lg:block';
const FADE_IN = 'linear-gradient(90deg, transparent, var(--gold))';
const FADE_OUT = 'linear-gradient(90deg, var(--gold), transparent)';

/** The time right now, refreshed every second. */
function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

/**
 * Always at the very top of the window: Bismillah, the greeting, today's date in the
 * English, Bangla and Hijri calendars, and a running clock (Bangladesh time).
 */
export function TopStrip() {
  const { t } = useTranslation();
  const { settings } = useSettings();
  const now = useNow();
  const iso = toDhakaIso(now);
  const today = iso.slice(0, 10);
  const { language: lang, digits } = settings;
  const num = (n: number | string) => withDigits(String(n), digits);

  const bangla = banglaDate(today);
  const hijri = hijriDate(today, settings.hijriOffset);
  const hour24 = Number(iso.slice(11, 13));
  const hour12 = hour24 % 12 || 12;
  const clock = `${num(String(hour12).padStart(2, '0'))}:${num(iso.slice(14, 16))}:${num(iso.slice(17, 19))}`;

  const dates: [label: string, value: string][] = [
    [t('strip.english'), formatDate(today, lang, digits)],
    [
      t('strip.bangla'),
      `${num(bangla.day)} ${banglaMonthName(bangla.month, lang)} ${num(bangla.year)}`,
    ],
    [t('strip.hijri'), `${num(hijri.day)} ${hijriMonthName(hijri.month, lang)} ${num(hijri.year)}`],
  ];

  return (
    <div
      className="grid shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-x-6 border-b border-sidebar-line px-5 py-2 text-sidebar-fg"
      // A gentle glow behind the Bismillah, fading into the sidebar colour at both ends.
      style={{
        background:
          'linear-gradient(90deg, var(--sidebar) 0%, var(--sidebar-active) 50%, var(--sidebar) 100%)',
      }}
    >
      <p className="flex min-w-0 items-center gap-2.5 text-lg font-medium text-white">
        <MoonStar className="size-5 shrink-0 text-gold" strokeWidth={1.75} aria-hidden />
        <span className="truncate">{t('strip.salam')}</span>
      </p>

      <div className="flex items-center gap-4">
        <span aria-hidden className={ornament} style={{ backgroundImage: FADE_IN }} />
        <p
          lang="ar"
          dir="rtl"
          className="text-[1.75rem] leading-none whitespace-nowrap text-gold"
          style={{ fontFamily: '"Amiri", "Geeza Pro", "Traditional Arabic", serif' }}
        >
          بِسْمِ ٱللَّٰهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ
        </p>
        <span aria-hidden className={ornament} style={{ backgroundImage: FADE_OUT }} />
      </div>

      <div className="flex min-w-0 items-center justify-end gap-4">
        <dl className="flex items-center divide-x divide-white/15">
          {dates.map(([label, value]) => (
            <div key={label} className="px-4 first:pl-0 last:pr-0">
              <dt className="text-xs leading-tight text-sidebar-muted">{label}</dt>
              <dd className="leading-snug font-medium whitespace-nowrap text-white">{value}</dd>
            </div>
          ))}
        </dl>
        <time
          dateTime={iso}
          aria-label={t('strip.clock')}
          // Fixed width, and every digit in its own equal cell, so nothing shifts as it ticks.
          className="flex w-46 shrink-0 items-center justify-center gap-2 rounded-lg bg-gold py-1.5 text-xl font-bold whitespace-nowrap text-sidebar shadow-[0_0_0_3px_rgb(231_201_127/0.25)]"
        >
          <Clock className="size-5 shrink-0" strokeWidth={2} aria-hidden />
          <span aria-hidden className="flex items-center">
            {[...clock].map((ch, i) => (
              <span
                key={i}
                className={ch === ':' ? 'w-[0.4em] text-center' : 'w-[0.68em] text-center'}
              >
                {ch}
              </span>
            ))}
          </span>
          <span className="sr-only">{clock}</span>
          <span className="w-7 text-sm font-semibold">
            {t(hour24 < 12 ? 'strip.am' : 'strip.pm')}
          </span>
        </time>
      </div>
    </div>
  );
}
