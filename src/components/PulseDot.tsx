import { cn } from '@/lib/cn';

/** A small red dot with a soft pulse, to draw the eye to money that is owed. */
export function PulseDot({ label, className }: { label: string; className?: string }) {
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={cn('relative inline-flex size-2.5', className)}
    >
      <span className="absolute inline-flex size-full animate-ping rounded-full bg-danger opacity-70" />
      <span className="relative inline-flex size-2.5 rounded-full bg-danger" />
    </span>
  );
}
