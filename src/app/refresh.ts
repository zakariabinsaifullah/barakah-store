import type { QueryClient } from '@tanstack/react-query';

/**
 * Queries that do NOT read the shop's records: asking GitHub for an app update (the
 * internet, up to 20 seconds when the line is slow or down), the app's own version, and the
 * start-with-the-computer switch. A save must never wait for these.
 */
const NOT_SHOP_DATA = new Set(['app-update', 'app-version', 'autostart']);

/**
 * Refreshes every screen after the shop's records changed. Only local database queries are
 * refetched, so it takes milliseconds and is safe to wait for before closing a form.
 */
export function refreshShopData(queryClient: QueryClient): Promise<void> {
  return queryClient.invalidateQueries({
    predicate: (query) => !NOT_SHOP_DATA.has(String(query.queryKey[0])),
  });
}
