import { ChevronDown } from 'lucide-react';
import { forwardRef, type SelectHTMLAttributes } from 'react';
import { cn } from '@/lib/cn';

type Props = SelectHTMLAttributes<HTMLSelectElement> & { wrapperClassName?: string };

/**
 * Dropdown with our own look. The system look is switched off because macOS and Windows
 * otherwise force their own (shorter) height, which does not line up with inputs and buttons.
 */
export const Select = forwardRef<HTMLSelectElement, Props>(
  ({ className, wrapperClassName, children, ...props }, ref) => (
    <div className={cn('relative', wrapperClassName)}>
      <select
        ref={ref}
        className={cn(
          'h-10 w-full appearance-none rounded-lg border border-line-strong bg-surface pr-9 pl-3 text-ink disabled:opacity-60',
          className,
        )}
        {...props}
      >
        {children}
      </select>
      <ChevronDown
        className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted"
        aria-hidden
      />
    </div>
  ),
);
Select.displayName = 'Select';
