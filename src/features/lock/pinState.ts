import { useQuery } from '@tanstack/react-query';
import { useApp } from '@/app/appContext';
import { getAllSettings } from '@/db/repos/settingsRepo';

export interface PinState {
  hash: string;
  salt: string;
  /** Minutes without activity before the app locks itself. */
  idleMinutes: number;
}

export const DEFAULT_IDLE_MINUTES = 10;

export function parsePinState(raw: Record<string, string | undefined>): PinState | null {
  if (!raw.pin_hash || !raw.pin_salt) return null;
  const idle = Number(raw.pin_idle_minutes);
  return {
    hash: raw.pin_hash,
    salt: raw.pin_salt,
    idleMinutes: Number.isInteger(idle) && idle >= 1 ? idle : DEFAULT_IDLE_MINUTES,
  };
}

/** The PIN of this computer, or null when no PIN is set. */
export function usePinState(initial?: PinState | null) {
  const { ctx } = useApp();
  return useQuery({
    queryKey: ['pin-state'],
    queryFn: async () => parsePinState(await getAllSettings(ctx.db)),
    initialData: initial,
  });
}
