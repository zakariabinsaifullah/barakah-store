import type { FieldValues, Path, UseFormSetError } from 'react-hook-form';
import type { z } from 'zod';
import { RepoError } from '@/db/repos/errors';

/**
 * Validates form values with the zod schema (the single source of validation).
 * On failure the messages are put on the fields and null is returned.
 */
export function validate<TForm extends FieldValues, TOut>(
  schema: z.ZodType<TOut>,
  values: TForm,
  setError: UseFormSetError<TForm>,
): TOut | null {
  const result = schema.safeParse(values);
  if (result.success) return result.data;
  for (const issue of result.error.issues) {
    setError(issue.path.join('.') as Path<TForm>, { message: issue.message });
  }
  return null;
}

/** i18n key for anything thrown while saving. */
export function errorKey(e: unknown): string {
  return e instanceof RepoError ? `errors.${e.code}` : 'common.saveFailed';
}
