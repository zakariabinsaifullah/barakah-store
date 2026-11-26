import { useQuery } from '@tanstack/react-query';
import { check, type Update } from '@tauri-apps/plugin-updater';

/** Look again every six hours while the app stays open. */
const RECHECK_MS = 6 * 60 * 60 * 1000;

/**
 * Asks GitHub Releases whether a newer signed version exists. With no internet (the normal
 * state of the shop PC) it simply answers "nothing new": the app never depends on it.
 */
export async function findUpdate(): Promise<Update | null> {
  try {
    return await check({ timeout: 20_000 });
  } catch {
    return null;
  }
}

/** The update that is waiting, if any. Shared by the top-bar button and the settings card. */
export function useUpdate() {
  return useQuery({
    queryKey: ['app-update'],
    queryFn: findUpdate,
    staleTime: RECHECK_MS,
    refetchInterval: RECHECK_MS,
    refetchOnWindowFocus: false,
    retry: false,
  });
}
