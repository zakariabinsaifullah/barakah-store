import './styles/fonts.css';
import './styles/globals.css';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Toaster } from 'sonner';
import { useSettings } from './app/settingsContext';
import { AppContext } from './app/appContext';
import { AppGate } from './app/AppGate';
import { bootstrap } from './app/bootstrap';
import { SettingsProvider } from './app/settingsContext';
import i18n from './i18n';

const root = createRoot(document.getElementById('root') as HTMLElement);
const queryClient = new QueryClient({
  // The data is local SQLite: reading is cheap, so always show fresh data; no retries needed.
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false, staleTime: 0 } },
});

function ThemedToaster() {
  const { settings } = useSettings();
  return <Toaster position="top-right" theme={settings.theme} richColors closeButton />;
}

root.render(<p className="p-6 text-muted">{i18n.t('app.loading')}</p>);

bootstrap()
  .then(({ app, display, onboarded, pin }) => {
    root.render(
      <StrictMode>
        <AppContext.Provider value={app}>
          <QueryClientProvider client={queryClient}>
            <SettingsProvider db={app.ctx.db} initial={display}>
              <AppGate onboarded={onboarded} pin={pin} />
              <ThemedToaster />
            </SettingsProvider>
          </QueryClientProvider>
        </AppContext.Provider>
      </StrictMode>,
    );
  })
  .catch((e: unknown) => {
    console.error(e);
    root.render(
      <div className="mx-auto max-w-xl p-8">
        <h1 className="text-xl font-bold text-danger">{i18n.t('app.startError')}</h1>
        <p className="mt-2">{i18n.t('app.startErrorHelp')}</p>
        <pre className="mt-4 rounded-lg border border-line bg-surface p-3 text-sm whitespace-pre-wrap">
          {e instanceof Error ? e.message : String(e)}
        </pre>
      </div>,
    );
  });
