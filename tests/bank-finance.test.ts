import { describe, expect, it } from 'vitest';
import {
  bankOverview, buildClosing, canCloseMonth, canReopenMonth, computeDay, computeMonth, createMovement,
  currentBalance, validateConsumption, type LedgerContext,
} from '../src/domain/bank';
import { brazilNationalHolidays, indexOverrides } from '../src/domain/calendar';
import { createDefaultSettings, createMonthlyPayment } from '../src/domain/defaults';
import {
  computeAdvance, computeFinal, hourlyRate, overtimeRate, overtimeTable, overtimeValue, roundCents,
} from '../src/domain/finance';
import type { DayOverride, HourMovement, MonthClosing, TimeEntry } from '../src/domain/types';

function entry(date: string, e: string | null, lo: string | null, li: string | null, x: string | null, extra: Partial<TimeEntry> = {}): TimeEntry {
  return {
    id: date, updatedAt: '', createdAt: '', date, entry: e, lunchOut: lo, lunchIn: li, exit: x,
    notes: '', debitAsCompensation: false, corrections: [], ...extra,
  };
}

function ctxOf(opts: {
  today: string; start?: string; entries?: TimeEntry[]; overrides?: DayOverride[];
  movements?: HourMovement[]; closings?: MonthClosing[]; absence?: boolean;
}): LedgerContext {
  const settings = createDefaultSettings(opts.today);
  settings.schedule.startDate = opts.start ?? `${opts.today.slice(0, 7)}-01`;
  settings.schedule.countMissingAsAbsence = !!opts.absence;
  return {
    settings,
    today: opts.today,
    entries: new Map((opts.entries ?? []).map((e) => [e.date, e])),
    overrides: indexOverrides(opts.overrides ?? []),
    movements: opts.movements ?? [],
    closings: new Map((opts.closings ?? []).map((c) => [c.month, c])),
  };
}

const ov = (date: string, type: DayOverride['type'], extra: Partial<DayOverride> = {}): DayOverride => ({
  id: date + type, updatedAt: '', date, type, description: '', ...extra,
});

// Dezembro/2026: 01 = terça. 05/06 = sáb/dom.
describe('Escala 5x2 e calendário', () => {
  it('fins de semana são descanso e não geram débito', () => {
    const ctx = ctxOf({ today: '2026-12-09' });
    const sat = computeDay('2026-12-05', ctx);
    expect(sat.info.kind).toBe('rest');
    expect(sat.expected).toBe(0);
    expect(sat.debit).toBe(0);
  });

  it('feriado, férias e afastamento não geram saldo negativo', () => {
    const ctx = ctxOf({
      today: '2026-12-31', absence: true,
      overrides: [ov('2026-12-25', 'holiday'), ov('2026-12-28', 'vacation'), ov('2026-12-29', 'leave'), ov('2026-12-30', 'dayoff')],
    });
    for (const d of ['2026-12-25', '2026-12-28', '2026-12-29', '2026-12-30']) {
      const r = computeDay(d, ctx);
      expect(r.expected).toBe(0);
      expect(r.debit).toBe(0);
    }
    // sem override e com falta habilitada → débito integral
    expect(computeDay('2026-12-31', { ...ctx, today: '2027-01-01' }).debit).toBe(528);
  });

  it('feriado recorrente vale para outros anos', () => {
    const ctx = ctxOf({ today: '2027-12-31', start: '2026-01-01', overrides: [ov('2026-12-25', 'holiday', { recurring: true })] });
    expect(computeDay('2027-12-24', ctx).info.kind).toBe('work');
    expect(computeDay('2026-12-25', ctx).info.kind).toBe('holiday');
    expect(computeDay('2027-12-25', ctx).info.kind).toBe('holiday');
  });

  it('dia de trabalho excepcional (sábado)', () => {
    const ctx = ctxOf({ today: '2026-12-09', overrides: [ov('2026-12-05', 'workday', { expectedMinutes: 240 })], entries: [entry('2026-12-05', '08:00', null, null, '12:30')] });
    const r = computeDay('2026-12-05', ctx);
    expect(r.info.kind).toBe('extra_work');
    expect(r.balance).toBe(30);
  });

  it('feriados nacionais incluem Sexta-feira Santa', () => {
    const h = brazilNationalHolidays(2027);
    expect(h.find((x) => x.name === 'Sexta-feira Santa')?.date).toBe('2027-03-26');
  });
});

describe('Banco de horas', () => {
  const entries = [
    entry('2026-12-01', '07:00', '11:00', '12:00', '17:00'), // +12
    entry('2026-12-02', '07:00', '11:00', '12:00', '16:30'), // -18
    entry('2026-12-03', '07:00', '11:00', '12:00', '18:48'), // +120
    entry('2026-12-04', '07:00', '11:00', null, null), // incompleto
  ];

  it('saldo mensal, créditos, débitos e incompletos', () => {
    const ctx = ctxOf({ today: '2026-12-04', entries });
    const m = computeMonth('2026-12', ctx).summary;
    expect(m.credits).toBe(132);
    expect(m.debits).toBe(18);
    expect(m.finalBalance).toBe(114);
    expect(m.workedDays).toBe(3);
    expect(m.workedMinutes).toBe(540 + 510 + 648);
    // dia 04 é hoje e está incompleto → em andamento
    expect(computeDay('2026-12-04', ctx).flag).toBe('pending_today');
    // no dia seguinte, passa a "incompleto"
    expect(computeMonth('2026-12', { ...ctx, today: '2026-12-05' }).summary.incompleteDays).toBe(1);
  });

  it('saldo negativo acumulado', () => {
    const ctx = ctxOf({ today: '2026-12-02', entries: [entry('2026-12-01', '07:30', '11:00', '12:00', '16:00')] });
    expect(currentBalance(ctx)).toBe(-78);
    expect(bankOverview(ctx).negative).toBe(78);
  });

  it('compensação consome horas positivas e não pode exceder o saldo', () => {
    const base = ctxOf({ today: '2026-12-09', entries });
    expect(validateConsumption(200, base)).toMatch(/insuficiente/);
    expect(validateConsumption(60, base)).toBeNull();
    const comp = createMovement({ date: '2026-12-09', type: 'compensation', minutes: 60, justification: 'Saída antecipada', status: 'applied' });
    const ctx = { ...base, movements: [comp] };
    const s = computeMonth('2026-12', ctx).summary;
    expect(s.compensations).toBe(60);
    expect(s.finalBalance).toBe(54);
  });

  it('débito marcado como compensação não conta como hora negativa', () => {
    const ctx = ctxOf({ today: '2026-12-09', entries: [entry('2026-12-01', '07:00', '11:00', '12:00', '18:48'), entry('2026-12-02', '07:00', '11:00', '12:00', '15:48', { debitAsCompensation: true })] });
    const s = computeMonth('2026-12', ctx).summary;
    expect(s.negativeMinutes).toBe(0);
    expect(s.compensations).toBe(60);
    expect(s.finalBalance).toBe(60);
  });

  it('folga compensada no calendário consome a jornada do banco', () => {
    const ctx = ctxOf({ today: '2026-12-09', entries: [entry('2026-12-01', '06:00', '11:00', '12:00', '20:00')], overrides: [ov('2026-12-02', 'compensation')] });
    const s = computeMonth('2026-12', ctx).summary;
    expect(s.credits).toBe(780 - 528);
    expect(s.compensations).toBe(528);
    expect(s.finalBalance).toBe(252 - 528);
  });

  it('horas pagas saem do banco uma única vez (approved → paid)', () => {
    const pay = createMovement({ date: '2026-12-09', type: 'payment', minutes: 60, justification: '', status: 'approved', competence: '2026-12', percent: 50, target: 'final' });
    const ctx = ctxOf({ today: '2026-12-09', entries, movements: [pay] });
    expect(currentBalance(ctx)).toBe(114 - 60);
    const paid = { ...pay, status: 'paid' as const };
    expect(currentBalance({ ...ctx, movements: [paid] })).toBe(114 - 60);
    const cancelled = { ...pay, status: 'cancelled' as const };
    expect(currentBalance({ ...ctx, movements: [cancelled] })).toBe(114);
  });

  it('mudança de mês e de ano: saldo transportado', () => {
    const ctx = ctxOf({
      today: '2027-01-05', start: '2026-12-01',
      entries: [...entries, entry('2027-01-04', '07:00', '11:00', '12:00', '17:48')],
    });
    const jan = computeMonth('2027-01', ctx).summary;
    expect(jan.previousBalance).toBe(114);
    expect(jan.finalBalance).toBe(114 + 60);
  });

  it('fechamento mensal preserva histórico e transporta saldo', () => {
    const ctx = ctxOf({ today: '2027-01-05', start: '2026-12-01', entries });
    expect(canCloseMonth('2027-01', ctx).ok).toBe(false); // dezembro ainda aberto
    expect(canCloseMonth('2026-12', ctx).ok).toBe(true);
    const closing = buildClosing('2026-12', ctx);
    expect(closing.summary.finalBalance).toBe(114);
    expect(closing.rows).toHaveLength(31);

    // após fechar, alterar registros de dezembro não muda o saldo transportado
    const changed = new Map(ctx.entries);
    changed.set('2026-12-07', entry('2026-12-07', '07:00', '11:00', '12:00', '20:48'));
    const closedCtx = { ...ctx, entries: changed, closings: new Map([['2026-12', closing]]) };
    expect(computeMonth('2027-01', closedCtx).summary.previousBalance).toBe(114);
    expect(canReopenMonth('2026-12', closedCtx).ok).toBe(true);
    expect(canCloseMonth('2026-12', closedCtx).ok).toBe(false);
  });

  it('falta (opcional) gera débito integral', () => {
    const ctx = ctxOf({ today: '2026-12-03', absence: true });
    const s = computeMonth('2026-12', ctx).summary;
    expect(s.debits).toBe(528 * 2);
    expect(s.missingDays).toBe(2);
  });
});

describe('Financeiro', () => {
  const settings = createDefaultSettings('2026-12-09');

  it('hora normal e hora extra', () => {
    expect(hourlyRate(3200, 220)).toBeCloseTo(14.545454, 5);
    expect(overtimeRate(3200, 220, 50)).toBeCloseTo(21.818181, 5);
    expect(overtimeRate(3200, 220, 100)).toBeCloseTo(29.090909, 5);
  });

  it('tabela de horas extras', () => {
    const t = overtimeTable(settings.finance, 50);
    expect(t.map((r) => r.value)).toEqual([21.82, 43.64, 109.09, 218.18, 436.36, 654.55]);
    expect(roundCents(overtimeValue(90, overtimeRate(3200, 220, 50)))).toBe(32.73);
  });

  const mov = (minutes: number, target: 'advance' | 'final'): HourMovement =>
    createMovement({ date: '2026-12-05', type: 'payment', minutes, justification: '', status: 'approved', competence: '2026-12', percent: 50, target });

  it('adiantamento de 40% = R$ 1.280,00', () => {
    const p = createMonthlyPayment('2026-12', settings);
    const a = computeAdvance(p, []);
    expect(a.base).toBe(1280);
    expect(a.total).toBe(1280);
  });

  it('pagamento final base = R$ 1.920,00 antes de descontos', () => {
    const p = createMonthlyPayment('2026-12', settings);
    const f = computeFinal(p, []);
    expect(f.salaryBalance).toBe(1920);
    expect(f.net).toBe(1920);
    expect(f.monthTotal).toBe(3200);
  });

  it('extras no adiantamento NÃO são somadas novamente no pagamento final', () => {
    const p = { ...createMonthlyPayment('2026-12', settings), includeOvertimeInAdvance: true };
    const movements = [mov(120, 'advance'), mov(60, 'final')];
    const a = computeAdvance(p, movements);
    const f = computeFinal(p, movements);
    expect(a.overtimeValue).toBe(43.64);
    expect(a.total).toBe(1323.64);
    expect(f.overtimeValue).toBe(21.82);
    expect(f.net).toBe(1941.82);
    expect(a.total + f.net).toBeCloseTo(3200 + 65.45, 1); // 3 h extras, sem dupla contagem
  });

  it('se o adiantamento não inclui extras, todas vão para o final', () => {
    const p = createMonthlyPayment('2026-12', settings);
    const movements = [mov(120, 'advance'), mov(60, 'final')];
    expect(computeAdvance(p, movements).overtimeValue).toBe(0);
    expect(computeFinal(p, movements).overtimeValue).toBe(65.45);
  });

  it('descontos, benefícios e diferença entre previsto e recebido', () => {
    const p = {
      ...createMonthlyPayment('2026-12', settings),
      inss: 280.5, irrf: 15.2,
      otherDiscounts: [{ id: '1', label: 'Plano', amount: 50 }],
      benefits: [{ id: '2', label: 'Auxílio', amount: 100 }],
      advanceReceived: 1270, finalReceived: 1700,
    };
    const a = computeAdvance(p, []);
    expect(a.difference).toBe(-10);
    const f = computeFinal(p, []);
    // 1920 + 100 + 10 (diferença adiantamento) - 280,50 - 15,20 - 50
    expect(f.net).toBe(1684.3);
    expect(f.difference).toBe(15.7);
  });
});
