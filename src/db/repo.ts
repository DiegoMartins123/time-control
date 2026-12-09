/**
 * Repositório — única porta de escrita no banco. Concentra validações e integridade:
 *  - um registro de ponto por data; marcações duplicadas são bloqueadas;
 *  - correções exigem justificativa e ficam registradas (auditoria);
 *  - meses fechados não aceitam alterações até serem reabertos com autorização;
 *  - compensações e pagamentos não podem exceder o saldo positivo disponível;
 *  - horas pagas mudam de status (nunca são recontadas).
 */
import { db } from './db';
import type {
  Correction, DayOverride, HHmm, HourMovement, ISODate, MarkField, MonthClosing, MonthKey,
  MonthlyPayment, NotificationLog, Settings, TimeEntry,
} from '../domain/types';
import { createDefaultSettings, createMonthlyPayment } from '../domain/defaults';
import { MARK_FIELDS, MARK_LABELS, validateMarks } from '../domain/journey';
import { isValidHHmm, monthLabel, monthOf, nowISO, toMinutes, uuid } from '../domain/time';
import {
  buildClosing, canCloseMonth, canReopenMonth, createMovement, isMonthLocked, validateConsumption, type LedgerContext,
} from '../domain/bank';
import { indexOverrides } from '../domain/calendar';
import { verifyPin } from '../lib/security';

export class DomainError extends Error {}

// ---------- Configurações ----------

export async function ensureSettings(): Promise<Settings> {
  const s = await db.settings.get('default');
  if (s) return s;
  const fresh = createDefaultSettings();
  await db.settings.put(fresh);
  return fresh;
}

export async function saveSettings(s: Settings): Promise<void> {
  if (s.finance.divisor <= 0) throw new DomainError('Divisor deve ser maior que zero.');
  if (s.finance.grossSalary < 0) throw new DomainError('Salário inválido.');
  if (s.schedule.dailyMinutes <= 0 || s.schedule.dailyMinutes > 1440) throw new DomainError('Jornada diária inválida.');
  for (const f of MARK_FIELDS) if (!isValidHHmm(s.schedule[f])) throw new DomainError(`Horário inválido: ${MARK_LABELS[f]}`);
  await db.settings.put({ ...s, updatedAt: nowISO() });
}

// ---------- Contexto do razão ----------

export async function loadLedgerContext(today: ISODate): Promise<LedgerContext> {
  const [settings, entries, overrides, movements, closings] = await Promise.all([
    ensureSettings(),
    db.entries.toArray(),
    db.overrides.toArray(),
    db.movements.toArray(),
    db.closings.toArray(),
  ]);
  return {
    settings,
    today,
    entries: new Map(entries.filter((e) => !e.deleted).map((e) => [e.date, e])),
    overrides: indexOverrides(overrides),
    movements: movements.filter((m) => !m.deleted),
    closings: new Map(closings.filter((c) => !c.deleted).map((c) => [c.month, c])),
  };
}

async function assertUnlocked(date: ISODate) {
  const closings = await db.closings.toArray();
  const map = new Map(closings.filter((c) => !c.deleted).map((c) => [c.month, c]));
  if (isMonthLocked(date, map)) {
    throw new DomainError(`${monthLabel(monthOf(date))} está fechado. Reabra o fechamento para alterar.`);
  }
}

// ---------- Registro de ponto ----------

function emptyEntry(date: ISODate): TimeEntry {
  const now = nowISO();
  return {
    id: uuid(), updatedAt: now, createdAt: now, date, entry: null, lunchOut: null, lunchIn: null, exit: null,
    notes: '', debitAsCompensation: false, corrections: [],
  };
}

export async function getEntry(date: ISODate): Promise<TimeEntry | undefined> {
  const e = await db.entries.where('date').equals(date).first();
  return e && !e.deleted ? e : undefined;
}

/**
 * Registra UMA marcação (botões de ponto). Impede:
 *  - marcar um campo já preenchido (use correção);
 *  - marcações em sequência com menos de 1 minuto (duplo toque);
 *  - ordem inválida.
 */
export async function registerMark(date: ISODate, field: MarkField, time: HHmm): Promise<TimeEntry> {
  await assertUnlocked(date);
  return db.transaction('rw', db.entries, async () => {
    const existing = await db.entries.where('date').equals(date).first();
    const e = existing && !existing.deleted ? existing : { ...emptyEntry(date), id: existing?.id ?? uuid() };
    if (e[field]) {
      throw new DomainError(`${MARK_LABELS[field]} já registrada às ${e[field]}. Para alterar, use "Corrigir".`);
    }
    const idx = MARK_FIELDS.indexOf(field);
    const prevField = MARK_FIELDS.slice(0, idx).reverse().find((f) => e[f]);
    if (prevField && e[prevField] && Math.abs(toMinutes(e[prevField]!) - toMinutes(time)) < 1) {
      throw new DomainError('Marcação duplicada: aguarde ao menos 1 minuto entre as marcações.');
    }
    const next = { ...e, [field]: time, deleted: false, updatedAt: nowISO() } as TimeEntry;
    const errors = validateMarks(next);
    if (errors.length) throw new DomainError(errors.join(' '));
    await db.entries.put(next);
    return next;
  });
}

export interface EntryInput {
  entry: HHmm | null;
  lunchOut: HHmm | null;
  lunchIn: HHmm | null;
  exit: HHmm | null;
  notes: string;
  debitAsCompensation: boolean;
}

/**
 * Salva/corrige um registro manualmente. Alterar marcações JÁ EXISTENTES exige justificativa,
 * que fica gravada no histórico de correções (horário anterior → novo).
 */
export async function saveEntry(date: ISODate, input: EntryInput, reason: string): Promise<TimeEntry> {
  await assertUnlocked(date);
  const norm = (v: string | null) => (v && v.trim() ? v.trim() : null);
  const marks = { entry: norm(input.entry), lunchOut: norm(input.lunchOut), lunchIn: norm(input.lunchIn), exit: norm(input.exit) };
  const errors = validateMarks(marks);
  if (errors.length) throw new DomainError(errors.join(' '));

  return db.transaction('rw', db.entries, async () => {
    const existing = await db.entries.where('date').equals(date).first();
    const base = existing && !existing.deleted ? existing : null;
    const corrections: Correction[] = [];
    const at = nowISO();
    if (base) {
      for (const f of MARK_FIELDS) {
        if (base[f] && base[f] !== marks[f]) corrections.push({ at, field: f, from: base[f], to: marks[f], reason });
      }
      if (base.debitAsCompensation !== input.debitAsCompensation) {
        corrections.push({ at, field: 'flags', from: String(base.debitAsCompensation), to: String(input.debitAsCompensation), reason });
      }
    }
    if (corrections.length && reason.trim().length < 3) {
      throw new DomainError('Informe a justificativa da correção (mínimo 3 caracteres).');
    }
    const next: TimeEntry = {
      ...(base ?? { ...emptyEntry(date), id: existing?.id ?? uuid() }),
      ...marks,
      notes: input.notes.trim(),
      debitAsCompensation: input.debitAsCompensation,
      corrections: [...(base?.corrections ?? []), ...corrections],
      deleted: false,
      updatedAt: at,
    };
    await db.entries.put(next);
    return next;
  });
}

export async function deleteEntry(date: ISODate, reason: string): Promise<void> {
  await assertUnlocked(date);
  if (reason.trim().length < 3) throw new DomainError('Informe a justificativa para excluir o registro.');
  const e = await db.entries.where('date').equals(date).first();
  if (!e) return;
  const at = nowISO();
  await db.entries.put({
    ...e, entry: null, lunchOut: null, lunchIn: null, exit: null, deleted: true, updatedAt: at,
    corrections: [...e.corrections, { at, field: 'flags', from: 'registro', to: 'excluído', reason }],
  });
}

// ---------- Calendário ----------

export async function saveOverride(o: Omit<DayOverride, 'id' | 'updatedAt'> & { id?: string }): Promise<void> {
  await assertUnlocked(o.date);
  const existing = await db.overrides.where('date').equals(o.date).first();
  await db.overrides.put({ ...o, id: existing?.id ?? o.id ?? uuid(), deleted: false, updatedAt: nowISO() });
}

export async function removeOverride(date: ISODate): Promise<void> {
  await assertUnlocked(date);
  const existing = await db.overrides.where('date').equals(date).first();
  if (existing) await db.overrides.put({ ...existing, deleted: true, updatedAt: nowISO() });
}

/** Cadastra um período (ex.: férias) — um override por dia. */
export async function saveOverrideRange(from: ISODate, to: ISODate, type: DayOverride['type'], description: string) {
  if (to < from) throw new DomainError('Data final anterior à inicial.');
  const { addDays } = await import('../domain/time');
  let count = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) {
    await saveOverride({ date: d, type, description });
    if (++count > 366) throw new DomainError('Período máximo de 1 ano.');
  }
  return count;
}

// ---------- Banco de horas ----------

export async function addMovement(
  input: Omit<HourMovement, 'id' | 'updatedAt' | 'createdAt' | 'status'> & { status?: HourMovement['status'] },
  today: ISODate,
): Promise<HourMovement> {
  await assertUnlocked(input.date);
  if (!Number.isInteger(input.minutes) || input.minutes <= 0) throw new DomainError('Quantidade de horas inválida.');
  if (input.justification.trim().length < 3) throw new DomainError('Informe a justificativa.');
  if (input.type === 'compensation' || input.type === 'payment') {
    const ctx = await loadLedgerContext(today);
    const err = validateConsumption(input.minutes, ctx);
    if (err) throw new DomainError(err);
  }
  if (input.type === 'payment' && !input.competence) throw new DomainError('Informe a competência do pagamento.');
  const status = input.status ?? (input.type === 'payment' ? 'approved' : 'applied');
  const m = createMovement({ ...input, status });
  await db.movements.put(m);
  return m;
}

export async function setMovementStatus(id: string, status: HourMovement['status']): Promise<void> {
  const m = await db.movements.get(id);
  if (!m) throw new DomainError('Movimentação não encontrada.');
  await assertUnlocked(m.date);
  if (m.status === 'paid' && status !== 'paid') throw new DomainError('Horas já pagas não podem ser alteradas.');
  await db.movements.put({ ...m, status, updatedAt: nowISO() });
}

export async function deleteMovement(id: string): Promise<void> {
  const m = await db.movements.get(id);
  if (!m) return;
  await assertUnlocked(m.date);
  if (m.status === 'paid') throw new DomainError('Horas já pagas não podem ser excluídas.');
  await db.movements.put({ ...m, deleted: true, updatedAt: nowISO() });
}

// ---------- Fechamento ----------

export async function closeMonth(month: MonthKey, today: ISODate): Promise<MonthClosing> {
  const ctx = await loadLedgerContext(today);
  const check = canCloseMonth(month, ctx);
  if (!check.ok) throw new DomainError(check.reason!);
  const existing = await db.closings.where('month').equals(month).first();
  const closing = buildClosing(month, ctx, existing);
  await db.closings.put({ ...closing, deleted: false });
  return closing;
}

/** Reabre mediante autorização: PIN (se configurado) ou confirmação digitada. */
export async function reopenMonth(month: MonthKey, today: ISODate, reason: string, pinOrConfirm: string): Promise<void> {
  const settings = await ensureSettings();
  if (settings.security.pinHash) {
    if (!(await verifyPin(pinOrConfirm, settings.security))) throw new DomainError('PIN incorreto.');
  } else if (pinOrConfirm.trim().toUpperCase() !== 'REABRIR') {
    throw new DomainError('Digite REABRIR para confirmar.');
  }
  if (reason.trim().length < 3) throw new DomainError('Informe o motivo da reabertura.');
  const ctx = await loadLedgerContext(today);
  const check = canReopenMonth(month, ctx);
  if (!check.ok) throw new DomainError(check.reason!);
  const c = ctx.closings.get(month)!;
  await db.closings.put({
    ...c, status: 'reopened', updatedAt: nowISO(),
    history: [...c.history, { at: nowISO(), action: 'reopened', reason }],
  });
}

// ---------- Financeiro ----------

export async function getOrCreatePayment(month: MonthKey): Promise<MonthlyPayment> {
  const existing = await db.payments.where('month').equals(month).first();
  if (existing && !existing.deleted) return existing;
  const settings = await ensureSettings();
  const p = { ...createMonthlyPayment(month, settings), id: existing?.id ?? uuid() };
  await db.payments.put(p);
  return p;
}

export async function savePayment(p: MonthlyPayment): Promise<void> {
  if (p.divisor <= 0) throw new DomainError('Divisor inválido.');
  if (p.advancePercent < 0 || p.advancePercent > 100) throw new DomainError('Percentual de adiantamento inválido.');
  for (const v of [p.inss, p.irrf, p.grossSalary]) if (!Number.isFinite(v) || v < 0) throw new DomainError('Valores devem ser positivos.');
  await db.payments.put({ ...p, updatedAt: nowISO() });
}

/**
 * Confirma recebimento. Marca as horas extras aprovadas da competência como PAGAS:
 *  - adiantamento: apenas as de destino 'advance' (se o adiantamento as incluir);
 *  - final: todas as restantes aprovadas da competência.
 */
export async function confirmReceipt(month: MonthKey, kind: 'advance' | 'final', amount: number): Promise<void> {
  if (!Number.isFinite(amount) || amount < 0) throw new DomainError('Valor recebido inválido.');
  const p = await getOrCreatePayment(month);
  const at = nowISO();
  await db.transaction('rw', db.payments, db.movements, async () => {
    if (kind === 'advance') await db.payments.put({ ...p, advanceReceived: amount, advanceReceivedAt: at, updatedAt: at });
    else await db.payments.put({ ...p, finalReceived: amount, finalReceivedAt: at, updatedAt: at });
    const ms = await db.movements.where('competence').equals(month).toArray();
    for (const m of ms) {
      if (m.deleted || m.type !== 'payment' || m.status !== 'approved') continue;
      const target = m.target ?? 'final';
      const paidNow = kind === 'advance' ? target === 'advance' && p.includeOvertimeInAdvance : true;
      if (paidNow) await db.movements.put({ ...m, status: 'paid', updatedAt: at });
    }
  });
}

// ---------- Notificações ----------

/** Registra notificação; retorna false se já havia sido enviada (prevenção de duplicidade). */
export async function logNotification(log: Omit<NotificationLog, 'id' | 'updatedAt' | 'key'>): Promise<boolean> {
  const key = `${log.date}|${log.kind}`;
  try {
    await db.notifications.add({ ...log, key, id: uuid(), updatedAt: nowISO() });
    return true;
  } catch {
    return false; // índice único &key violado → já notificado
  }
}
