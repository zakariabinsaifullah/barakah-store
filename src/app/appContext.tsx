import { createContext, useContext } from 'react';
import type { RepoCtx } from '@/db/repos/base';

export interface AppInfo {
  /** Everything a repository write needs: database, clock, device id. */
  ctx: RepoCtx;
  deviceCode: string;
  dataDir: string;
}

export const AppContext = createContext<AppInfo | null>(null);

export function useApp(): AppInfo {
  const value = useContext(AppContext);
  if (!value) throw new Error('useApp must be used inside AppContext');
  return value;
}
