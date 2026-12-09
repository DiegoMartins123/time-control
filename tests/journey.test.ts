import { describe, expect, it } from 'vitest';
import { computeDayBalance, computeWorked, nextMark, roundMinutes, validateMarks } from '../src/domain/journey';
import { decimalHoursToMinutes, formatDuration, parseDurationInput, toMinutes, addMonths, weekStart, monthDates } from '../src/domain/time';
import type { ToleranceSettings } from '../src/domain/types';

const NO_TOL: ToleranceSettings = { perMarkMinutes: 0, dailyMinutes: 0, rounding: 'none', roundingStep: 5 };
const SCHEDULE = { entry: '07:00', lunchOut: '11:00', lunchIn: '12:00', exit: '16:48', dailyMinutes: 528 };
const marks = (entry: string | null, lunchOut: string | null, lunchIn: string | null, exit: string | null) => ({ entry, lunchOut, lunchIn, exit });

describe('Jornada — exemplos obrigatórios', () => {
  it('8,8 horas = 8 horas e 48 minutos (528 min)', () => {
    expect(decimalHoursToMinutes(8.8)).toBe(528);
    expect(formatDuration(528)).toBe('8h48');
  });

  it('jornada normal 07:00–11:00 / 12:00–16:48 = 8h48, saldo 0', () => {
    const r = computeDayBalance(marks('07:00', '11:00', '12:00', '16:48'), 528, SCHEDULE, NO_TOL);
    expect(r.worked).toBe(528);
    expect(r.balance).toBe(0);
  });

  it('07:00–11:00 / 12:00–17:00 = 9h trabalhadas e +12 min', () => {
    const r = computeDayBalance(marks('07:00', '11:00', '12:00', '17:00'), 528, SCHEDULE, NO_TOL);
    expect(r.worked).toBe(540);
    expect(r.balance).toBe(12);
    expect(formatDuration(r.balance!, { sign: true })).toBe('+0h12');
  });

  it('07:00–11:00 / 12:00–16:30 = 8h30 e −18 min', () => {
    const r = computeDayBalance(marks('07:00', '11:00', '12:00', '16:30'), 528, SCHEDULE, NO_TOL);
    expect(r.worked).toBe(510);
    expect(r.balance).toBe(-18);
    expect(formatDuration(r.balance!)).toBe('-0h18');
  });
});

describe('Jornada — cenários', () => {
  it('atraso na entrada gera saldo negativo', () => {
    const r = computeDayBalance(marks('07:25', '11:00', '12:00', '16:48'), 528, SCHEDULE, NO_TOL);
    expect(r.balance).toBe(-25);
  });

  it('saída antecipada gera saldo negativo', () => {
    const r = computeDayBalance(marks('07:00', '11:00', '12:00', '15:48'), 528, SCHEDULE, NO_TOL);
    expect(r.balance).toBe(-60);
  });

  it('jornada incompleta não gera saldo', () => {
    const r = computeDayBalance(marks('07:00', '11:00', null, null), 528, SCHEDULE, NO_TOL);
    expect(r.status).toBe('incomplete');
    expect(r.worked).toBe(240);
    expect(r.balance).toBeNull();
    expect(r.missing).toEqual(['lunchIn', 'exit']);
  });

  it('jornada sem intervalo (somente entrada e saída)', () => {
    const r = computeWorked(marks('08:00', null, null, '12:00'));
    expect(r.status).toBe('complete_no_break');
    expect(r.worked).toBe(240);
  });

  it('virada de dia (saída após meia-noite)', () => {
    const r = computeDayBalance(marks('18:00', '22:00', '23:00', '03:48'), 528, null, NO_TOL);
    expect(r.crossesMidnight).toBe(true);
    expect(r.worked).toBe(528);
    expect(r.balance).toBe(0);
  });

  it('dia de folga trabalhado: tudo é crédito', () => {
    const r = computeDayBalance(marks('08:00', '12:00', '13:00', '15:00'), 0, null, NO_TOL);
    expect(r.balance).toBe(360);
  });

  it('marcações fora de ordem / iguais são inválidas', () => {
    expect(validateMarks(marks('07:00', '07:00', null, null)).length).toBeGreaterThan(0);
    expect(validateMarks(marks('07:00', null, '12:00', null)).length).toBeGreaterThan(0);
    expect(validateMarks(marks('7:00', null, null, null)).length).toBeGreaterThan(0);
    expect(validateMarks(marks('07:00', '11:00', '12:00', '16:48'))).toEqual([]);
  });

  it('próxima marcação', () => {
    expect(nextMark(marks(null, null, null, null))).toBe('entry');
    expect(nextMark(marks('07:00', '11:00', null, null))).toBe('lunchIn');
    expect(nextMark(marks('07:00', '11:00', '12:00', '16:48'))).toBeNull();
  });
});

describe('Tolerâncias e arredondamentos (sem alterar horários originais)', () => {
  it('tolerância de 5 min por marcação', () => {
    const tol = { ...NO_TOL, perMarkMinutes: 5 };
    const m = marks('07:04', '11:00', '12:00', '16:52');
    const r = computeDayBalance(m, 528, SCHEDULE, tol);
    expect(r.worked).toBe(528); // bruto: 236 + 292
    expect(r.balance).toBe(0);
    expect(m.entry).toBe('07:04'); // original intacto
  });

  it('tolerância diária de 10 min', () => {
    const tol = { ...NO_TOL, dailyMinutes: 10 };
    expect(computeDayBalance(marks('07:00', '11:00', '12:00', '16:56'), 528, SCHEDULE, tol).balance).toBe(0);
    expect(computeDayBalance(marks('07:00', '11:00', '12:00', '17:00'), 528, SCHEDULE, tol).balance).toBe(12);
  });

  it('arredondamento', () => {
    expect(roundMinutes(12, 'nearest', 5)).toBe(10);
    expect(roundMinutes(-18, 'nearest', 5)).toBe(-20);
    expect(roundMinutes(12, 'down', 5)).toBe(10);
    expect(roundMinutes(12, 'up', 15)).toBe(15);
    expect(roundMinutes(12, 'none', 5)).toBe(12);
  });
});

describe('Utilitários de tempo', () => {
  it('conversões', () => {
    expect(toMinutes('16:48')).toBe(1008);
    expect(parseDurationInput('8:48')).toBe(528);
    expect(parseDurationInput('8h48')).toBe(528);
    expect(parseDurationInput('8,8')).toBe(528);
    expect(parseDurationInput('90m')).toBe(90);
    expect(parseDurationInput('abc')).toBeNull();
  });

  it('mudança de mês e de ano', () => {
    expect(addMonths('2026-12', 1)).toBe('2027-01');
    expect(addMonths('2026-01', -1)).toBe('2025-12');
    expect(monthDates('2028-02')).toHaveLength(29);
    expect(weekStart('2027-01-01')).toBe('2026-12-28');
  });
});
