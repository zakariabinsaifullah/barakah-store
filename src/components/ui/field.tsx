import {
  forwardRef,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  useId,
} from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/cn';
import { Select } from './select';

const controlClass =
  'h-10 w-full rounded-lg border border-line-strong bg-surface px-3 py-1.5 text-ink placeholder:text-subtle disabled:opacity-60';

interface WrapProps {
  label: string;
  /** i18n key of the error message. */
  error?: string;
  hint?: string;
  required?: boolean;
  className?: string;
}

function Wrap({
  id,
  label,
  error,
  hint,
  required,
  className,
  children,
}: WrapProps & { id: string; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1 block text-sm font-medium text-muted">
        {label}
        {required && <span className="text-danger"> *</span>}
      </label>
      {children}
      {error ? (
        <p role="alert" className="mt-1 text-sm text-danger">
          {t(error)}
        </p>
      ) : (
        hint && <p className="mt-1 text-sm text-subtle">{hint}</p>
      )}
    </div>
  );
}

type TextFieldProps = WrapProps & Omit<InputHTMLAttributes<HTMLInputElement>, 'className'>;

export const TextField = forwardRef<HTMLInputElement, TextFieldProps>(
  ({ label, error, hint, required, className, ...props }, ref) => {
    const id = useId();
    return (
      <Wrap
        id={id}
        label={label}
        error={error}
        hint={hint}
        required={required}
        className={className}
      >
        <input
          id={id}
          ref={ref}
          autoComplete="off"
          aria-invalid={!!error}
          className={cn(controlClass, error && 'border-danger')}
          {...props}
        />
      </Wrap>
    );
  },
);
TextField.displayName = 'TextField';

type SelectFieldProps = WrapProps &
  Omit<SelectHTMLAttributes<HTMLSelectElement>, 'className'> & { children: ReactNode };

export const SelectField = forwardRef<HTMLSelectElement, SelectFieldProps>(
  ({ label, error, hint, required, className, children, ...props }, ref) => {
    const id = useId();
    return (
      <Wrap
        id={id}
        label={label}
        error={error}
        hint={hint}
        required={required}
        className={className}
      >
        <Select id={id} ref={ref} className={cn(error && 'border-danger')} {...props}>
          {children}
        </Select>
      </Wrap>
    );
  },
);
SelectField.displayName = 'SelectField';

type CheckFieldProps = { label: string } & Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>;

export const CheckField = forwardRef<HTMLInputElement, CheckFieldProps>(
  ({ label, className, ...props }, ref) => (
    <label className={cn('flex min-h-10 items-center gap-3', className)}>
      <input ref={ref} type="checkbox" className="size-5 accent-(--accent)" {...props} />
      <span>{label}</span>
    </label>
  ),
);
CheckField.displayName = 'CheckField';
