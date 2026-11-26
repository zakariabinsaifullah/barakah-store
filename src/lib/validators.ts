/** zod pieces shared by every form. Messages are i18n keys (errors.*). */
import { z } from 'zod';
import { parseExpiryInput } from '@/domain/dates';
import { parseIntLoose } from '@/domain/digits';
import { toPaisa } from '@/domain/money';
import { normalisePhone } from '@/domain/phone';

const fail = (ctx: z.RefinementCtx, message: string) => {
  ctx.addIssue({ code: 'custom', message });
  return z.NEVER;
};

export const requiredText = z.string().trim().min(1, 'errors.required');

export const optionalText = z
  .string()
  .trim()
  .transform((v) => v || null);

/** Taka typed in Bangla or English digits → paisa. */
export const money = z.string().transform((v, ctx) => {
  if (!v.trim()) return fail(ctx, 'errors.required');
  return toPaisa(v) ?? fail(ctx, 'errors.badAmount');
});

export const optionalMoney = z.string().transform((v, ctx) => {
  if (!v.trim()) return null;
  return toPaisa(v) ?? fail(ctx, 'errors.badAmount');
});

/** Whole number typed in Bangla or English digits; empty counts as `empty`. */
export const wholeNumber = (opts: { min?: number; empty?: number } = {}) =>
  z.string().transform((v, ctx) => {
    if (!v.trim()) {
      return opts.empty !== undefined ? opts.empty : fail(ctx, 'errors.required');
    }
    const n = parseIntLoose(v);
    if (n === null || n < (opts.min ?? 0)) return fail(ctx, 'errors.badNumber');
    return n;
  });

export const optionalPhone = z.string().transform((v, ctx) => {
  if (!v.trim()) return null;
  return normalisePhone(v) ?? fail(ctx, 'errors.badPhone');
});

/** "MM/YYYY" or a full date → YYYY-MM-DD; empty → null. */
export const optionalExpiry = z.string().transform((v, ctx) => {
  if (!v.trim()) return null;
  return parseExpiryInput(v) ?? fail(ctx, 'errors.badExpiry');
});
