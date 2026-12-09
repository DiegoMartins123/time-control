/**
 * Backup completo (JSON) com validação de esquema na importação (zod).
 */
import { z } from 'zod';
import { db } from '../db/db';
import { nowISO } from '../domain/time';

const BACKUP_VERSION = 1;

const meta = { id: z.string(), updatedAt: z.string(), deleted: z.boolean().optional() };
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const entrySchema = z.object({
  ...meta, date: isoDate, entry: hhmm, lunchOut: hhmm, lunchIn: hhmm, exit: hhmm,
  notes: z.string(), debitAsCompensation: z.boolean(), corrections: z.array(z.any()), createdAt: z.string(),
});
const overrideSchema = z.object({
  ...meta, date: isoDate, type: z.enum(['holiday', 'vacation', 'leave', 'dayoff', 'compensation', 'workday']),
  description: z.string(), expectedMinutes: z.number().int().optional(), recurring: z.boolean().optional(),
});
const movementSchema = z.object({
  ...meta, date: isoDate, type: z.enum(['adjust_credit', 'adjust_debit', 'compensation', 'payment']),
  minutes: z.number().int().positive(), justification: z.string(),
  status: z.enum(['pending', 'approved', 'paid', 'cancelled', 'applied']),
  competence: z.string().optional(), percent: z.number().optional(), target: z.enum(['advance', 'final']).optional(),
  createdAt: z.string(),
});

const backupSchema = z.object({
  app: z.literal('time-control'),
  version: z.number(),
  exportedAt: z.string(),
  data: z.object({
    settings: z.array(z.object({ id: z.literal('default') }).passthrough()),
    entries: z.array(entrySchema),
    overrides: z.array(overrideSchema),
    movements: z.array(movementSchema),
    closings: z.array(z.object({ ...meta, month: z.string() }).passthrough()),
    payments: z.array(z.object({ ...meta, month: z.string() }).passthrough()),
    notifications: z.array(z.object({ ...meta, key: z.string() }).passthrough()).optional(),
  }),
});

export type BackupFile = z.infer<typeof backupSchema>;

export async function exportBackup(): Promise<BackupFile> {
  const [settings, entries, overrides, movements, closings, payments, notifications] = await Promise.all([
    db.settings.toArray(), db.entries.toArray(), db.overrides.toArray(), db.movements.toArray(),
    db.closings.toArray(), db.payments.toArray(), db.notifications.toArray(),
  ]);
  return {
    app: 'time-control', version: BACKUP_VERSION, exportedAt: nowISO(),
    data: { settings, entries, overrides, movements, closings, payments, notifications } as unknown as BackupFile['data'],
  };
}

/** Importa backup substituindo os dados locais (transação atômica). */
export async function importBackup(raw: unknown): Promise<{ entries: number }> {
  const parsed = backupSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error('Arquivo de backup inválido: ' + parsed.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
  }
  const d = parsed.data.data;
  await db.transaction('rw', [db.settings, db.entries, db.overrides, db.movements, db.closings, db.payments, db.notifications], async () => {
    await Promise.all([db.settings.clear(), db.entries.clear(), db.overrides.clear(), db.movements.clear(), db.closings.clear(), db.payments.clear(), db.notifications.clear()]);
    await db.settings.bulkPut(d.settings as never);
    await db.entries.bulkPut(d.entries as never);
    await db.overrides.bulkPut(d.overrides as never);
    await db.movements.bulkPut(d.movements as never);
    await db.closings.bulkPut(d.closings as never);
    await db.payments.bulkPut(d.payments as never);
    if (d.notifications) await db.notifications.bulkPut(d.notifications as never);
  });
  return { entries: d.entries.length };
}

export async function lastBackupAt(): Promise<string | null> {
  return ((await db.meta.get('lastBackupAt'))?.value as string) ?? null;
}

export async function markBackupDone(): Promise<void> {
  await db.meta.put({ key: 'lastBackupAt', value: nowISO() });
}
