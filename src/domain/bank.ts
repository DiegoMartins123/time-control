/**
 * BANCO DE HORAS — razão (ledger) derivado do ponto + movimentações manuais + fechamentos.
 *
 * Saldo final do mês = Saldo anterior + Créditos − Débitos − Compensações − Horas pagas
 *
 *  - Créditos/débitos diários são DERIVADOS dos registros de ponto (origem "ponto").
 *  - Folgas compensadas (calendário) e débitos marcados como compensação viram "compensações".
 *  - Horas extras aprovadas para pagamento SAEM do banco no momento da aprovação; ao serem pagas
 *    mudam apenas de status (approved → paid), portanto nunca são contadas duas vezes.
 *  - Meses fechados usam o snapshot gravado; o saldo é transportado ao mês seguinte.
 */
import type {
  ClosingRow, HourMovement, ISODate, MonthClosing, MonthKey, MonthSummary, Settings, TimeEntry,
} from './types';
import { DAY_KIND_LABEL, getDayInfo, type DayInfo, type OverrideIndex } from './calendar';
import { computeDayBalance, type EntryStatus } from './journey';
import { addMonths, monthDates, monthOf, nowISO, uuid, WEEKDAY_SHORT, weekStart } from './time';

export type DayFlag =
  | 'ok'
  | 'incomplete'
  | 'invalid'
  | 'missing'
  | 'absence'
  | 'future'
  | 'before_start'
  | 'pending_today'
  | 'off';

export interface DayResult {
  date: ISODate;
  info: DayInfo;
  entry: TimeEntry | null;
  status: EntryStatus;
  flag: DayFlag;
  worked: number;
  expected: number;
  /** Saldo considerado no banco (0 se não contabilizado). */
  balance: number;
  credit: number;
  /** Débito em minutos (positivo). */
  debit: number;
  /** Compensação em minutos (positivo). */
  compensation: number;
  counted: boolean;
}

export interface LedgerContext {
  settings: Settings;
  entries: Map<ISODate, TimeEntry>;
  overrides: OverrideIndex;
  movements: HourMovement[];
  closings: Map<MonthKey, MonthClosing>;
  today: ISODate;
}

export function isActiveMovement(m: HourMovement): boolean {
  return !m.deleted && m.status !== 'cancelled';
}

/** Efeito (em minutos, com sinal) de uma movimentação manual no saldo do banco. */
export function movementEffect(m: HourMovement): number {
  if (!isActiveMovement(m)) return 0;
  switch (m.type) {
    case 'adjust_credit':
      return m.minutes;
    case 'adjust_debit':
    case 'compensation':
      return -m.minutes;
    case 'payment':
      return m.status === 'approved' || m.status === 'paid' ? -m.minutes : 0;
  }
}

export function computeDay(date: ISODate, ctx: LedgerContext): DayResult {
  const { settings, today } = ctx;
  const info = getDayInfo(date, settings, ctx.overrides);
  const entry = ctx.entries.get(date) ?? null;
  const live = entry && !entry.deleted ? entry : null;
  const base: DayResult = {
    date, info, entry: live, status: 'empty', flag: 'ok', worked: 0, expected: info.expected,
    balance: 0, credit: 0, debit: 0, compensation: 0, counted: false,
  };

  if (date < settings.schedule.startDate) return { ...base, flag: 'before_start' };

  const calc = live
    ? computeDayBalance(live, info.expected, info.schedule, settings.tolerance)
    : null;
  if (calc) {
    base.status = calc.status;
    base.worked = calc.worked;
  }

  // Compensação de calendário (folga compensada) consome horas do banco no próprio dia.
  const calendarComp = date <= today ? info.compensationMinutes : 0;

  if (date > today) {
    return { ...base, flag: 'future' };
  }

  if (calc && calc.balance != null) {
    const bal = calc.balance;
    const r: DayResult = { ...base, balance: bal, counted: true, flag: 'ok', compensation: calendarComp };
    if (bal > 0) r.credit = bal;
    else if (bal < 0) {
      if (live?.debitAsCompensation) r.compensation += -bal;
      else r.debit = -bal;
    }
    return r;
  }

  if (calc && calc.status === 'invalid') return { ...base, flag: 'invalid', compensation: calendarComp };
  if (calc && calc.status === 'incomplete') {
    return { ...base, flag: date === today ? 'pending_today' : 'incomplete', compensation: calendarComp };
  }

  // Sem registro
  if (info.expected === 0) return { ...base, flag: 'off', compensation: calendarComp, counted: calendarComp > 0 };
  if (date === today) return { ...base, flag: 'pending_today' };
  if (settings.schedule.countMissingAsAbsence) {
    return { ...base, flag: 'absence', balance: -info.expected, debit: info.expected, counted: true };
  }
  return { ...base, flag: 'missing' };
}

export interface MonthMovementTotals {
  adjustCredit: number;
  adjustDebit: number;
  manualCompensation: number;
  paid: number; // aprovadas + pagas (saem do banco)
  paidOnly: number; // efetivamente pagas
  approvedPending: number;
}

export function movementsInMonth(month: MonthKey, movements: HourMovement[]): HourMovement[] {
  return movements.filter((m) => !m.deleted && monthOf(m.date) === month);
}

export function totalsOfMovements(list: HourMovement[]): MonthMovementTotals {
  const t: MonthMovementTotals = { adjustCredit: 0, adjustDebit: 0, manualCompensation: 0, paid: 0, paidOnly: 0, approvedPending: 0 };
  for (const m of list) {
    if (!isActiveMovement(m)) continue;
    if (m.type === 'adjust_credit') t.adjustCredit += m.minutes;
    else if (m.type === 'adjust_debit') t.adjustDebit += m.minutes;
    else if (m.type === 'compensation') t.manualCompensation += m.minutes;
    else if (m.type === 'payment') {
      if (m.status === 'approved' || m.status === 'paid') t.paid += m.minutes;
      if (m.status === 'paid') t.paidOnly += m.minutes;
      if (m.status === 'approved') t.approvedPending += m.minutes;
    }
  }
  return t;
}

export interface WeekSummary {
  weekStart: ISODate;
  worked: number;
  expected: number;
  balance: number;
}

export interface MonthResult {
  month: MonthKey;
  days: DayResult[];
  summary: MonthSummary;
  weeks: WeekSummary[];
  movements: HourMovement[];
  closing: MonthClosing | null;
  isClosed: boolean;
  /** Saldo acumulado ao final de cada dia (gráfico de evolução). */
  evolution: { date: ISODate; balance: number }[];
  /** Jornada prevista para o mês inteiro (inclusive dias futuros). */
  expectedFullMonth: number;
  expectedDaysFullMonth: number;
}

function startMonth(ctx: LedgerContext): MonthKey {
  return monthOf(ctx.settings.schedule.startDate);
}

/** Cálculo "ao vivo" do mês (ignora snapshot de fechamento). */
export function computeMonthLive(month: MonthKey, ctx: LedgerContext, previousBalance: number): MonthResult {
  const days = monthDates(month).map((d) => computeDay(d, ctx));
  const movements = movementsInMonth(month, ctx.movements);
  const mt = totalsOfMovements(movements);

  let worked = 0, expected = 0, overtime = 0, negative = 0, comp = 0, expectedDays = 0, workedDays = 0;
  let incomplete = 0, missing = 0, expectedFull = 0, expectedDaysFull = 0;
  for (const d of days) {
    if (d.flag === 'before_start') continue;
    if (d.info.expected > 0) {
      expectedFull += d.info.expected;
      expectedDaysFull++;
    }
    if (d.flag === 'future') continue;
    if (d.counted || d.flag === 'missing' || d.flag === 'incomplete' || d.flag === 'invalid') {
      if (d.info.expected > 0) {
        expected += d.info.expected;
        expectedDays++;
      }
    }
    if (d.counted && d.worked > 0) workedDays++;
    if (d.counted) worked += d.worked;
    overtime += d.credit;
    negative += d.debit;
    comp += d.compensation;
    if (d.flag === 'incomplete' || d.flag === 'invalid') incomplete++;
    if (d.flag === 'missing' || d.flag === 'absence') missing++;
  }

  const credits = overtime + mt.adjustCredit;
  const debits = negative + mt.adjustDebit;
  const compensations = comp + mt.manualCompensation;
  const finalBalance = previousBalance + credits - debits - compensations - mt.paid;

  // Evolução diária do saldo acumulado
  const movByDate = new Map<ISODate, number>();
  for (const m of movements) movByDate.set(m.date, (movByDate.get(m.date) ?? 0) + movementEffect(m));
  let running = previousBalance;
  const evolution: { date: ISODate; balance: number }[] = [];
  for (const d of days) {
    if (d.flag === 'future' && !movByDate.has(d.date)) continue;
    running += d.credit - d.debit - d.compensation + (movByDate.get(d.date) ?? 0);
    evolution.push({ date: d.date, balance: running });
  }

  const weekMap = new Map<ISODate, WeekSummary>();
  for (const d of days) {
    if (d.flag === 'before_start' || d.flag === 'future') continue;
    const ws = weekStart(d.date);
    const w = weekMap.get(ws) ?? { weekStart: ws, worked: 0, expected: 0, balance: 0 };
    if (d.counted) w.worked += d.worked;
    w.expected += d.info.expected; // previsto inclui dias úteis ainda sem registro

    w.balance += d.credit - d.debit - d.compensation;
    weekMap.set(ws, w);
  }

  const summary: MonthSummary = {
    month,
    expectedDays,
    workedDays,
    expectedMinutes: expected,
    workedMinutes: worked,
    overtimeMinutes: overtime,
    negativeMinutes: negative,
    previousBalance,
    credits,
    debits,
    compensations,
    paidMinutes: mt.paid,
    adjustments: mt.adjustCredit - mt.adjustDebit,
    finalBalance,
    incompleteDays: incomplete,
    missingDays: missing,
  };
  return {
    month, days, summary, weeks: [...weekMap.values()], movements, closing: null, isClosed: false, evolution,
    expectedFullMonth: expectedFull, expectedDaysFullMonth: expectedDaysFull,
  };
}

function isClosed(c: MonthClosing | undefined): c is MonthClosing {
  return !!c && !c.deleted && c.status === 'closed';
}

/**
 * Saldo anterior do mês: parte do último fechamento (transporte de saldo) e soma
 * os meses abertos intermediários calculados ao vivo.
 */
export function previousBalanceOf(month: MonthKey, ctx: LedgerContext): number {
  const start = startMonth(ctx);
  if (month <= start) return 0;
  let base = 0;
  let from = start;
  const closedBefore = [...ctx.closings.values()]
    .filter((c) => isClosed(c) && c.month < month)
    .sort((a, b) => b.month.localeCompare(a.month))[0];
  if (closedBefore) {
    base = closedBefore.summary.finalBalance;
    from = addMonths(closedBefore.month, 1);
  }
  for (let m = from; m < month; m = addMonths(m, 1)) {
    base = computeMonthLive(m, ctx, base).summary.finalBalance;
  }
  return base;
}

export function computeMonth(month: MonthKey, ctx: LedgerContext): MonthResult {
  const prev = previousBalanceOf(month, ctx);
  const live = computeMonthLive(month, ctx, prev);
  const closing = ctx.closings.get(month);
  if (isClosed(closing)) {
    return { ...live, summary: closing.summary, closing, isClosed: true };
  }
  const open = closing as MonthClosing | undefined;
  return { ...live, closing: open && !open.deleted ? open : null };
}

/** Saldo atual do banco (até hoje). */
export function currentBalance(ctx: LedgerContext): number {
  return computeMonth(monthOf(ctx.today), ctx).summary.finalBalance;
}

export interface BankOverview {
  balance: number;
  positiveAvailable: number;
  negative: number;
  compensatedTotal: number;
  approvedPending: number;
  paidTotal: number;
}

export function bankOverview(ctx: LedgerContext): BankOverview {
  const balance = currentBalance(ctx);
  let compensatedTotal = 0;
  const start = startMonth(ctx);
  for (let m = start; m <= monthOf(ctx.today); m = addMonths(m, 1)) {
    const r = computeMonth(m, ctx);
    compensatedTotal += r.summary.compensations;
  }
  const t = totalsOfMovements(ctx.movements);
  return {
    balance,
    positiveAvailable: Math.max(0, balance),
    negative: Math.max(0, -balance),
    compensatedTotal,
    approvedPending: t.approvedPending,
    paidTotal: t.paidOnly,
  };
}

/**
 * Valida uma nova movimentação que CONSOME horas positivas (compensação ou pagamento).
 * Impede usar mais horas do que o saldo positivo disponível.
 */
export function validateConsumption(minutes: number, ctx: LedgerContext): string | null {
  if (!Number.isInteger(minutes) || minutes <= 0) return 'Informe uma quantidade de minutos maior que zero.';
  const available = Math.max(0, currentBalance(ctx));
  if (minutes > available) {
    return `Saldo positivo insuficiente: disponível ${available} min, solicitado ${minutes} min.`;
  }
  return null;
}

export function createMovement(partial: Omit<HourMovement, 'id' | 'updatedAt' | 'createdAt'>): HourMovement {
  const now = nowISO();
  return { ...partial, id: uuid(), updatedAt: now, createdAt: now };
}

/** Linhas do relatório de fechamento. */
export function buildClosingRows(result: MonthResult): ClosingRow[] {
  return result.days.map((d) => ({
    date: d.date,
    weekday: WEEKDAY_SHORT[d.info.weekday],
    entry: d.entry?.entry ?? '',
    lunchOut: d.entry?.lunchOut ?? '',
    lunchIn: d.entry?.lunchIn ?? '',
    exit: d.entry?.exit ?? '',
    worked: d.worked,
    expected: d.info.expected,
    balance: d.credit - d.debit - d.compensation,
    notes: [d.entry?.notes, d.info.override ? d.info.label : '', flagLabel(d.flag)].filter(Boolean).join(' · '),
    kind: DAY_KIND_LABEL[d.info.kind],
  }));
}

export function flagLabel(flag: DayFlag): string {
  switch (flag) {
    case 'incomplete': return 'Registro incompleto';
    case 'invalid': return 'Registro inválido';
    case 'missing': return 'Sem registro';
    case 'absence': return 'Falta';
    case 'pending_today': return 'Em andamento';
    default: return '';
  }
}

export interface ClosingCheck {
  ok: boolean;
  reason?: string;
}

export function canCloseMonth(month: MonthKey, ctx: LedgerContext): ClosingCheck {
  const existing = ctx.closings.get(month);
  if (isClosed(existing)) return { ok: false, reason: 'Mês já fechado.' };
  const currentMonth = monthOf(ctx.today);
  if (month > currentMonth) return { ok: false, reason: 'Não é possível fechar um mês futuro.' };
  if (month < startMonth(ctx)) return { ok: false, reason: 'Mês anterior ao início do controle.' };
  const prev = addMonths(month, -1);
  if (prev >= startMonth(ctx) && !isClosed(ctx.closings.get(prev))) {
    return { ok: false, reason: `Feche primeiro o mês anterior (${prev}).` };
  }
  return { ok: true };
}

export function canReopenMonth(month: MonthKey, ctx: LedgerContext): ClosingCheck {
  if (!isClosed(ctx.closings.get(month))) return { ok: false, reason: 'Mês não está fechado.' };
  const next = addMonths(month, 1);
  if (isClosed(ctx.closings.get(next))) return { ok: false, reason: `Reabra primeiro o mês seguinte (${next}).` };
  return { ok: true };
}

export function buildClosing(month: MonthKey, ctx: LedgerContext, existing?: MonthClosing | null): MonthClosing {
  const prev = previousBalanceOf(month, ctx);
  const live = computeMonthLive(month, ctx, prev);
  const now = nowISO();
  return {
    id: existing?.id ?? uuid(),
    updatedAt: now,
    month,
    status: 'closed',
    closedAt: now,
    summary: live.summary,
    rows: buildClosingRows(live),
    history: [...(existing?.history ?? []), { at: now, action: 'closed', reason: '' }],
  };
}

export function isMonthLocked(date: ISODate, closings: Map<MonthKey, MonthClosing>): boolean {
  return isClosed(closings.get(monthOf(date)));
}
