import { useQuery } from '@tanstack/react-query';
import { useApp } from '@/app/appContext';
import { useBackupState } from '@/backup/useBackup';
import { listDismissed, loadAlertFacts } from '@/db/repos/alertsRepo';
import { markMissedPromises } from '@/db/repos/ledgerRepo';
import { buildAlerts, groupAlerts } from '@/domain/alerts';
import { todayDhaka, weekdayOf } from '@/domain/dates';

/** Today's alerts, grouped, without the ones hidden for today. */
export function useAlerts() {
  const { ctx } = useApp();
  const backup = useBackupState();
  const today = todayDhaka();
  const { data } = useQuery({
    queryKey: ['alerts', today, backup.stale],
    queryFn: async () => {
      // A promise whose day has passed becomes "missed" here.
      await markMissedPromises(ctx, today);
      const facts = await loadAlertFacts(ctx.db, today, backup.stale);
      const alerts = buildAlerts(facts, today, weekdayOf(today));
      return groupAlerts(alerts, await listDismissed(ctx.db, today));
    },
  });
  const groups = data ?? [];
  return { groups, count: groups.reduce((n, g) => n + g.items.length, 0), today };
}
