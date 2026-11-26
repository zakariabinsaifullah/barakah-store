import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

interface Props {
  icon: LucideIcon;
  title: string;
  /** Tells the user what to do next. */
  help?: string;
  action?: ReactNode;
}

export function EmptyState({ icon: Icon, title, help, action }: Props) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-16 text-center">
      <Icon className="size-12 text-subtle" aria-hidden />
      <p className="text-lg font-medium">{title}</p>
      {help && <p className="max-w-md text-muted">{help}</p>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}
