/**
 * Banco de dados local persistente (IndexedDB via Dexie).
 * Offline-first: todos os registros essenciais ficam gravados no dispositivo e
 * sobrevivem ao fechamento do app. A sincronização com Supabase é opcional (src/sync).
 *
 * Entidades (ver também supabase/schema.sql):
 *  settings       → usuário + configurações de jornada, escala, financeiro, alarmes, segurança
 *  entries        → registros de ponto (1 por data — índice único &date)
 *  overrides      → calendário: feriados, férias, afastamentos, folgas, compensações, dias extras (1 por data)
 *  movements      → movimentações do banco de horas (ajustes, compensações, pagamentos de horas extras)
 *  closings       → fechamentos mensais (1 por competência)
 *  payments       → competências financeiras: adiantamento + pagamento final (1 por competência)
 *  notifications  → histórico de notificações (chave única por dia/tipo → sem duplicidade)
 *  meta           → estado interno (ex.: última sincronização)
 */
import Dexie, { type Table } from 'dexie';
import type {
  DayOverride, HourMovement, MonthClosing, MonthlyPayment, NotificationLog, Settings, TimeEntry,
} from '../domain/types';

export interface MetaRow {
  key: string;
  value: unknown;
}

export class TimeControlDB extends Dexie {
  settings!: Table<Settings, string>;
  entries!: Table<TimeEntry, string>;
  overrides!: Table<DayOverride, string>;
  movements!: Table<HourMovement, string>;
  closings!: Table<MonthClosing, string>;
  payments!: Table<MonthlyPayment, string>;
  notifications!: Table<NotificationLog, string>;
  meta!: Table<MetaRow, string>;

  constructor(name = 'time-control') {
    super(name);
    this.version(1).stores({
      settings: 'id',
      entries: 'id, &date, updatedAt',
      overrides: 'id, &date, type, updatedAt',
      movements: 'id, date, type, status, competence, updatedAt',
      closings: 'id, &month, updatedAt',
      payments: 'id, &month, updatedAt',
      notifications: 'id, &key, date',
      meta: 'key',
    });
  }
}

export const db = new TimeControlDB();

export const SYNC_TABLES = ['entries', 'overrides', 'movements', 'closings', 'payments', 'notifications'] as const;
export type SyncTable = (typeof SYNC_TABLES)[number];

/** Solicita armazenamento persistente (evita limpeza automática pelo navegador). */
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    const storage = navigator.storage as StorageManager & { persist?: () => Promise<boolean> };
    if (storage?.persist) {
      const already = await storage.persisted();
      return already || (await storage.persist());
    }
  } catch {
    /* ignore */
  }
  return false;
}
