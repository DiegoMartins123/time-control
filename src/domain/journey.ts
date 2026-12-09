/**
 * MOTOR DE CÁLCULO DE JORNADA — minutos inteiros.
 *
 * Horas trabalhadas = (Saída almoço − Entrada) + (Saída final − Retorno almoço)
 * Saldo diário      = Horas trabalhadas − Jornada prevista
 *
 * Virada de dia: se uma marcação é menor que a anterior, considera-se que ocorreu após a meia-noite
 * (+1440 min). Só é permitida UMA virada e a jornada total não pode passar de 24h.
 *
 * Tolerâncias e arredondamentos são aplicados sobre cópias dos horários — os horários
 * originais registrados nunca são alterados.
 */
import type { DaySchedule, MarkField, TimeEntry, ToleranceSettings } from './types';
import { isValidHHmm, toMinutes } from './time';

export const MARK_FIELDS: MarkField[] = ['entry', 'lunchOut', 'lunchIn', 'exit'];
export const MARK_LABELS: Record<MarkField, string> = {
  entry: 'Entrada',
  lunchOut: 'Saída almoço',
  lunchIn: 'Retorno almoço',
  exit: 'Saída final',
};

export type EntryStatus = 'empty' | 'complete' | 'complete_no_break' | 'incomplete' | 'invalid';

export interface WorkedResult {
  status: EntryStatus;
  /** Minutos trabalhados (para 'incomplete', soma apenas os pares completos). */
  worked: number;
  /** Marcações normalizadas (minutos desde 00:00 do dia, com +1440 após virada). */
  normalized: Partial<Record<MarkField, number>>;
  crossesMidnight: boolean;
  missing: MarkField[];
  error?: string;
}

type Marks = Pick<TimeEntry, MarkField>;

/** Normaliza as marcações em ordem cronológica, tratando virada de dia. */
export function normalizeMarks(marks: Marks): { values: Partial<Record<MarkField, number>>; crosses: boolean; error?: string } {
  const values: Partial<Record<MarkField, number>> = {};
  let prev: number | null = null;
  let offset = 0;
  let crosses = false;
  for (const f of MARK_FIELDS) {
    const v = marks[f];
    if (v == null || v === '') continue;
    if (!isValidHHmm(v)) return { values, crosses, error: `Horário inválido em ${MARK_LABELS[f]}: ${v}` };
    let m = toMinutes(v) + offset;
    if (prev != null && m < prev) {
      if (crosses) return { values, crosses, error: 'Sequência de marcações inválida (mais de uma virada de dia).' };
      offset = 1440;
      m += 1440;
      crosses = true;
    }
    if (prev != null && m === prev) {
      return { values, crosses, error: `${MARK_LABELS[f]} igual à marcação anterior.` };
    }
    values[f] = m;
    prev = m;
  }
  const first = values.entry ?? values.lunchOut ?? values.lunchIn;
  const last = values.exit ?? values.lunchIn ?? values.lunchOut;
  if (first != null && last != null && last - first >= 1440) {
    return { values, crosses, error: 'Jornada superior a 24 horas.' };
  }
  return { values, crosses };
}

export function computeWorked(marks: Marks): WorkedResult {
  const missing = MARK_FIELDS.filter((f) => !marks[f]);
  if (missing.length === 4) return { status: 'empty', worked: 0, normalized: {}, crossesMidnight: false, missing };
  const { values: n, crosses, error } = normalizeMarks(marks);
  if (error) return { status: 'invalid', worked: 0, normalized: n, crossesMidnight: crosses, missing, error };

  const { entry: e, lunchOut: lo, lunchIn: li, exit: x } = n;
  if (e != null && lo != null && li != null && x != null) {
    return { status: 'complete', worked: lo - e + (x - li), normalized: n, crossesMidnight: crosses, missing };
  }
  if (e != null && x != null && lo == null && li == null) {
    return { status: 'complete_no_break', worked: x - e, normalized: n, crossesMidnight: crosses, missing };
  }
  // Incompleto: soma somente pares fechados.
  let worked = 0;
  if (e != null && lo != null) worked += lo - e;
  if (li != null && x != null) worked += x - li;
  return { status: 'incomplete', worked, normalized: n, crossesMidnight: crosses, missing };
}

/**
 * Aplica tolerância por marcação: marcação dentro de ±N min do horário previsto é considerada
 * no horário previsto (apenas para cálculo).
 */
export function applyMarkTolerance(marks: Marks, schedule: DaySchedule | null, perMark: number): Marks {
  if (!schedule || perMark <= 0) return marks;
  const out: Marks = { ...marks };
  for (const f of MARK_FIELDS) {
    const v = marks[f];
    if (!v || !isValidHHmm(v)) continue;
    const diff = Math.abs(toMinutes(v) - toMinutes(schedule[f]));
    if (diff <= perMark) out[f] = schedule[f];
  }
  return out;
}

export function roundMinutes(value: number, mode: ToleranceSettings['rounding'], step: number): number {
  if (mode === 'none' || step <= 1) return value;
  const sign = value < 0 ? -1 : 1;
  const abs = Math.abs(value);
  let r: number;
  if (mode === 'nearest') r = Math.round(abs / step) * step;
  else if (mode === 'down') r = Math.floor(abs / step) * step;
  else r = Math.ceil(abs / step) * step;
  return sign * r || 0;
}

export interface DayBalanceResult extends WorkedResult {
  /** Trabalhado considerando tolerâncias (para cálculo). */
  effectiveWorked: number;
  expected: number;
  /** Saldo do dia; null quando não calculável (incompleto/inválido/vazio). */
  balance: number | null;
}

/**
 * Calcula total e saldo do dia.
 * @param expected jornada prevista em minutos (0 para folga/feriado/etc.)
 * @param schedule horários previstos (para tolerância por marcação); null em dias sem jornada.
 */
export function computeDayBalance(
  marks: Marks,
  expected: number,
  schedule: DaySchedule | null,
  tolerance: ToleranceSettings,
): DayBalanceResult {
  const raw = computeWorked(marks);
  if (raw.status !== 'complete' && raw.status !== 'complete_no_break') {
    return { ...raw, effectiveWorked: raw.worked, expected, balance: null };
  }
  const tolMarks = expected > 0 ? applyMarkTolerance(marks, schedule, tolerance.perMarkMinutes) : marks;
  const eff = computeWorked(tolMarks);
  const effectiveWorked = eff.status === 'complete' || eff.status === 'complete_no_break' ? eff.worked : raw.worked;
  let balance = effectiveWorked - expected;
  if (tolerance.dailyMinutes > 0 && Math.abs(balance) <= tolerance.dailyMinutes) balance = 0;
  balance = roundMinutes(balance, tolerance.rounding, tolerance.roundingStep);
  return { ...raw, effectiveWorked, expected, balance };
}

/** Próxima marcação a registrar (para o botão inteligente). */
export function nextMark(marks: Marks): MarkField | null {
  for (const f of MARK_FIELDS) if (!marks[f]) return f;
  return null;
}

/**
 * Valida um registro manual. Retorna lista de erros (vazia = ok).
 * Impede marcações fora de ordem cronológica (exceto virada de dia única).
 */
export function validateMarks(marks: Marks): string[] {
  const errors: string[] = [];
  for (const f of MARK_FIELDS) {
    const v = marks[f];
    if (v && !isValidHHmm(v)) errors.push(`${MARK_LABELS[f]}: formato deve ser HH:mm.`);
  }
  if (errors.length) return errors;
  const { error } = normalizeMarks(marks);
  if (error) errors.push(error);
  if ((marks.lunchOut && !marks.entry) || (marks.lunchIn && !marks.lunchOut) || (marks.exit && marks.lunchIn && !marks.lunchOut)) {
    errors.push('Marcações devem seguir a ordem: Entrada → Saída almoço → Retorno → Saída final.');
  }
  return errors;
}
