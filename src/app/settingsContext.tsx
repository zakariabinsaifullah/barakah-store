import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { type DisplaySettings, displaySettingsToRows, FONT_FAMILY } from '@/config/settings';
import type { Db } from '@/db/client';
import { setSettings } from '@/db/repos/settingsRepo';
import i18n from '@/i18n';

interface SettingsValue {
  settings: DisplaySettings;
  /** Applies the change at once, then saves it. Rejects if saving fails. */
  update: (patch: Partial<DisplaySettings>) => Promise<void>;
}

const SettingsContext = createContext<SettingsValue | null>(null);

/** Font, text size and language are applied to the whole window through CSS variables. */
export function applyDisplaySettings(s: DisplaySettings): void {
  const root = document.documentElement;
  root.style.setProperty('--app-font', FONT_FAMILY[s.font]);
  root.style.setProperty('--app-font-size', `${s.fontSize}px`);
  root.dataset.theme = s.theme;
  // Read by index.html before the app loads, so a dark window never flashes white.
  try {
    localStorage.setItem('theme', s.theme);
  } catch {
    // Storage can be unavailable; the theme is still applied above.
  }
  root.lang = s.language;
  if (i18n.language !== s.language) void i18n.changeLanguage(s.language);
}

export function SettingsProvider({
  db,
  initial,
  children,
}: {
  db: Db;
  initial: DisplaySettings;
  children: ReactNode;
}) {
  const [settings, setLocal] = useState(initial);

  useEffect(() => applyDisplaySettings(settings), [settings]);

  const update = useCallback(
    async (patch: Partial<DisplaySettings>) => {
      const previous = settings;
      const next = { ...settings, ...patch };
      setLocal(next);
      try {
        await setSettings(db, displaySettingsToRows(next));
      } catch (e) {
        setLocal(previous);
        throw e;
      }
    },
    [db, settings],
  );

  const value = useMemo(() => ({ settings, update }), [settings, update]);
  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useSettings(): SettingsValue {
  const value = useContext(SettingsContext);
  if (!value) throw new Error('useSettings must be used inside SettingsProvider');
  return value;
}
