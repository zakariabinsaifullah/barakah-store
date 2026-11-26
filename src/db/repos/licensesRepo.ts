/** Licences that must be renewed (drug licence, trade licence…). */
import type { Db } from '@/db/client';
import { isValidYmd, type Ymd } from '@/domain/dates';
import { type RepoCtx, SyncBatch } from './base';
import { RepoError } from './errors';

export interface LicenseRow {
  id: string;
  name: string;
  number: string | null;
  expiry_date: Ymd;
  remind_days_before: number;
  note: string | null;
}

export interface LicenseInput {
  name: string;
  number: string | null;
  expiry_date: Ymd;
  remind_days_before: number;
  note: string | null;
}

export async function listLicenses(db: Db): Promise<LicenseRow[]> {
  return db.query<LicenseRow>(
    `SELECT id, name, number, expiry_date, remind_days_before, note
     FROM licenses WHERE deleted = 0 ORDER BY expiry_date`,
  );
}

function columns(input: LicenseInput) {
  const name = input.name.trim();
  if (!name) throw new RepoError('required');
  if (!isValidYmd(input.expiry_date)) throw new RepoError('badExpiry');
  if (!Number.isInteger(input.remind_days_before) || input.remind_days_before < 0) {
    throw new RepoError('badNumber');
  }
  return {
    name,
    number: input.number?.trim() || null,
    expiry_date: input.expiry_date,
    remind_days_before: input.remind_days_before,
    note: input.note?.trim() || null,
  };
}

export async function saveLicense(ctx: RepoCtx, input: LicenseInput, id?: string): Promise<void> {
  const batch = new SyncBatch(ctx);
  if (id) batch.update('licenses', id, columns(input));
  else batch.insert('licenses', columns(input));
  await batch.commit();
}

export async function removeLicense(ctx: RepoCtx, id: string): Promise<void> {
  const batch = new SyncBatch(ctx);
  batch.softDelete('licenses', id);
  await batch.commit();
}
