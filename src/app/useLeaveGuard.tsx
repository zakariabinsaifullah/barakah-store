import { type ReactNode, useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useBlocker } from 'react-router-dom';
import { ConfirmDialog } from '@/components/ConfirmDialog';

/**
 * Asks before leaving a screen that holds unsaved work (a cart, a half-typed purchase, a
 * stock count). Without it one press of F2 or a click on the menu throws the work away.
 *
 * Render `dialog` somewhere in the page. Call `allow()` just before the page itself
 * navigates away after a successful save.
 */
export function useLeaveGuard(dirty: boolean): { dialog: ReactNode; allow: () => void } {
  const { t } = useTranslation();
  const allowed = useRef(false);
  const leaving = useRef(false);
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirty && !allowed.current && currentLocation.pathname !== nextLocation.pathname,
  );
  const allow = useCallback(() => {
    allowed.current = true;
  }, []);

  const dialog = (
    <ConfirmDialog
      open={blocker.state === 'blocked'}
      onOpenChange={(open) => {
        if (!open && !leaving.current) blocker.reset?.();
      }}
      title={t('leave.title')}
      description={t('leave.body')}
      confirmLabel={t('leave.leave')}
      cancelLabel={t('leave.stay')}
      danger
      onConfirm={() => {
        leaving.current = true;
        blocker.proceed?.();
      }}
    />
  );
  return { dialog, allow };
}
