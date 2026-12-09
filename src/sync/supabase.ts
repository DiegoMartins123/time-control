/**
 * Sincronização opcional com Supabase (Postgres + Auth + RLS).
 *
 * Estratégia offline-first:
 *  - O app SEMPRE grava primeiro no IndexedDB local.
 *  - Quando há internet e o usuário está autenticado, `syncNow()` envia os registros alterados
 *    desde a última sincronização (upsert) e baixa os alterados no servidor.
 *  - Conflitos: vence o registro com `updatedAt` mais recente (last-write-wins).
 *  - Exclusões são lógicas (`deleted = true`) para propagar entre dispositivos.
 *
 * Configuração: defina VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY (.env) e execute supabase/schema.sql.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { db, SYNC_TABLES, type SyncTable } from '../db/db';
import type { Settings } from '../domain/types';
import { nowISO } from '../domain/time';

const URL_ = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const isSyncConfigured = Boolean(URL_ && KEY && !URL_.includes('SEU-PROJETO'));

let client: SupabaseClient | null = null;
export function supabase(): SupabaseClient | null {
  if (!isSyncConfigured) return null;
  client ??= createClient(URL_!, KEY!, { auth: { persistSession: true, autoRefreshToken: true } });
  return client;
}

/** Tabela remota correspondente a cada tabela local. */
const REMOTE: Record<SyncTable, string> = {
  entries: 'time_entries',
  overrides: 'day_overrides',
  movements: 'hour_movements',
  closings: 'month_closings',
  payments: 'monthly_payments',
  notifications: 'notification_logs',
};

const toSnake = (k: string) => k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
const toCamel = (k: string) => k.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());

function rowToRemote(row: Record<string, unknown>, userId: string) {
  const out: Record<string, unknown> = { user_id: userId };
  for (const [k, v] of Object.entries(row)) out[toSnake(k)] = v ?? null;
  out.deleted = Boolean(row.deleted);
  return out;
}

function rowFromRemote(row: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    if (k === 'user_id') continue;
    const key = toCamel(k);
    // Normaliza timestamps do Postgres para ISO UTC (comparação consistente com o local)
    out[key] = typeof v === 'string' && /At$/.test(key) && v ? new Date(v).toISOString() : v;
  }
  return out;
}

export async function signIn(email: string, password: string) {
  const sb = supabase();
  if (!sb) throw new Error('Sincronização não configurada.');
  const { error } = await sb.auth.signInWithPassword({ email, password });
  if (error) throw error;
}

export async function signUp(email: string, password: string) {
  const sb = supabase();
  if (!sb) throw new Error('Sincronização não configurada.');
  const { error } = await sb.auth.signUp({ email, password });
  if (error) throw error;
}

export async function signOut() {
  await supabase()?.auth.signOut();
}

export async function currentUserEmail(): Promise<string | null> {
  const sb = supabase();
  if (!sb) return null;
  const { data } = await sb.auth.getUser();
  return data.user?.email ?? null;
}

export interface SyncResult {
  pushed: number;
  pulled: number;
  at: string;
}

async function syncSettings(sb: SupabaseClient, userId: string, since: string) {
  const local = await db.settings.get('default');
  if (local && local.updatedAt > since) {
    const { error: e1 } = await sb.from('work_settings').upsert({
      user_id: userId, user_name: local.userName, schedule: local.schedule, tolerance: local.tolerance,
      alarms: local.alarms, ui: local.ui, updated_at: local.updatedAt,
    });
    if (e1) throw e1;
    const f = local.finance;
    const { error: e2 } = await sb.from('finance_settings').upsert({
      user_id: userId, gross_salary: f.grossSalary, divisor: f.divisor, overtime_percent: f.overtimePercent,
      advance_percent: f.advancePercent, include_overtime_in_advance: f.includeOvertimeInAdvance,
      advance_day: f.advanceDay, payment_day: f.paymentDay, updated_at: local.updatedAt,
    });
    if (e2) throw e2;
  }
  const { data: w } = await sb.from('work_settings').select('*').eq('user_id', userId).maybeSingle();
  const { data: fs } = await sb.from('finance_settings').select('*').eq('user_id', userId).maybeSingle();
  if (w && fs && (!local || w.updated_at > local.updatedAt)) {
    const merged: Settings = {
      ...(local as Settings),
      id: 'default',
      userName: w.user_name ?? '',
      schedule: w.schedule, tolerance: w.tolerance, alarms: w.alarms, ui: w.ui,
      finance: {
        grossSalary: Number(fs.gross_salary), divisor: Number(fs.divisor), overtimePercent: Number(fs.overtime_percent),
        advancePercent: Number(fs.advance_percent), includeOvertimeInAdvance: fs.include_overtime_in_advance,
        advanceDay: fs.advance_day, paymentDay: fs.payment_day,
      },
      updatedAt: w.updated_at,
    };
    await db.settings.put(merged);
  }
}

export async function syncNow(): Promise<SyncResult> {
  const sb = supabase();
  if (!sb) throw new Error('Sincronização não configurada (veja .env.example).');
  if (!navigator.onLine) throw new Error('Sem conexão com a internet.');
  const { data: auth } = await sb.auth.getUser();
  const userId = auth.user?.id;
  if (!userId) throw new Error('Faça login para sincronizar.');

  const since = ((await db.meta.get('lastSyncAt'))?.value as string) ?? '1970-01-01T00:00:00.000Z';
  const startedAt = nowISO();
  let pushed = 0;
  let pulled = 0;

  await syncSettings(sb, userId, since);

  for (const t of SYNC_TABLES) {
    const table = db[t] as unknown as import('dexie').Table<Record<string, unknown>, string>;
    // PUSH
    const changed = await table.where('updatedAt').above(since).toArray();
    if (changed.length) {
      const { error } = await sb.from(REMOTE[t]).upsert(changed.map((r) => rowToRemote(r, userId)), { onConflict: 'id' });
      if (error) throw new Error(`Falha ao enviar ${t}: ${error.message}`);
      pushed += changed.length;
    }
    // PULL
    const { data, error } = await sb.from(REMOTE[t]).select('*').eq('user_id', userId).gt('updated_at', since);
    if (error) throw new Error(`Falha ao baixar ${t}: ${error.message}`);
    for (const remote of data ?? []) {
      const row = rowFromRemote(remote);
      const local = await table.get(row.id as string);
      if (!local || String(local.updatedAt) < String(row.updatedAt)) {
        await table.put(row);
        pulled++;
      }
    }
  }
  await db.meta.put({ key: 'lastSyncAt', value: startedAt });
  return { pushed, pulled, at: startedAt };
}

/** Sincroniza automaticamente ao recuperar conexão (silencioso). */
export function setupAutoSync(onDone?: (r: SyncResult) => void) {
  if (!isSyncConfigured) return;
  const run = () => syncNow().then(onDone).catch(() => undefined);
  window.addEventListener('online', run);
  if (navigator.onLine) setTimeout(run, 3000);
}
