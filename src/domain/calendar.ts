/**
 * CALENDÁRIO INTELIGENTE — escala 5x2 + exceções (feriados, férias, afastamentos, folgas).
 * Define, para cada data, se é dia de trabalho e a jornada prevista.
 * Folgas, feriados, férias, afastamentos e folgas compensadas NÃO geram saldo negativo.
 */
import type { DayOverride, DayOverrideType, DaySchedule, ISODate, Settings, Weekday } from './types';
import { weekdayOf } from './time';

export type DayKind =
  | 'work'
  | 'rest'
  | 'holiday'
  | 'vacation'
  | 'leave'
  | 'dayoff'
  | 'compensation'
  | 'extra_work';

export const DAY_KIND_LABEL: Record<DayKind, string> = {
  work: 'Dia útil',
  rest: 'Descanso',
  holiday: 'Feriado',
  vacation: 'Férias',
  leave: 'Afastamento',
  dayoff: 'Folga',
  compensation: 'Folga compensada',
  extra_work: 'Trabalho excepcional',
};

export const OVERRIDE_LABEL: Record<DayOverrideType, string> = {
  holiday: 'Feriado',
  vacation: 'Férias',
  leave: 'Afastamento',
  dayoff: 'Folga excepcional',
  compensation: 'Folga compensada (banco)',
  workday: 'Dia de trabalho excepcional',
};

export interface DayInfo {
  date: ISODate;
  weekday: Weekday;
  kind: DayKind;
  /** Jornada prevista (minutos) — 0 em dias sem jornada. */
  expected: number;
  /** Minutos a consumir do banco (somente 'compensation'). */
  compensationMinutes: number;
  schedule: DaySchedule | null;
  override: DayOverride | null;
  label: string;
}

/** Jornada do dia da semana, considerando personalizações. */
export function scheduleFor(settings: Settings, weekday: Weekday): DaySchedule {
  const s = settings.schedule;
  const custom = s.perWeekday[weekday] ?? {};
  return {
    entry: custom.entry ?? s.entry,
    lunchOut: custom.lunchOut ?? s.lunchOut,
    lunchIn: custom.lunchIn ?? s.lunchIn,
    exit: custom.exit ?? s.exit,
    dailyMinutes: custom.dailyMinutes ?? s.dailyMinutes,
  };
}

export type OverrideIndex = { byDate: Map<ISODate, DayOverride>; recurring: Map<string, DayOverride> };

export function indexOverrides(overrides: DayOverride[]): OverrideIndex {
  const byDate = new Map<ISODate, DayOverride>();
  const recurring = new Map<string, DayOverride>();
  for (const o of overrides) {
    if (o.deleted) continue;
    byDate.set(o.date, o);
    if (o.recurring && o.type === 'holiday') recurring.set(o.date.slice(5), o);
  }
  return { byDate, recurring };
}

export function findOverride(idx: OverrideIndex, date: ISODate): DayOverride | null {
  return idx.byDate.get(date) ?? idx.recurring.get(date.slice(5)) ?? null;
}

export function getDayInfo(date: ISODate, settings: Settings, idx: OverrideIndex): DayInfo {
  const weekday = weekdayOf(date);
  const isWorkWeekday = settings.schedule.workDays.includes(weekday);
  const baseSchedule = scheduleFor(settings, weekday);
  const override = findOverride(idx, date);
  const base = { date, weekday, override, compensationMinutes: 0 };

  if (override) {
    switch (override.type) {
      case 'workday': {
        const expected = override.expectedMinutes ?? baseSchedule.dailyMinutes;
        return { ...base, kind: 'extra_work', expected, schedule: { ...baseSchedule, dailyMinutes: expected }, label: override.description || DAY_KIND_LABEL.extra_work };
      }
      case 'compensation':
        return {
          ...base,
          kind: 'compensation',
          expected: 0,
          compensationMinutes: isWorkWeekday ? baseSchedule.dailyMinutes : 0,
          schedule: null,
          label: override.description || DAY_KIND_LABEL.compensation,
        };
      default: {
        const kind = override.type as DayKind;
        return { ...base, kind, expected: 0, schedule: null, label: override.description || DAY_KIND_LABEL[kind] };
      }
    }
  }
  if (isWorkWeekday) {
    return { ...base, kind: 'work', expected: baseSchedule.dailyMinutes, schedule: baseSchedule, label: DAY_KIND_LABEL.work };
  }
  return { ...base, kind: 'rest', expected: 0, schedule: null, label: DAY_KIND_LABEL.rest };
}

/** Feriados nacionais fixos do Brasil (sugestão para cadastro rápido). */
export const BR_FIXED_HOLIDAYS: { mmdd: string; name: string }[] = [
  { mmdd: '01-01', name: 'Confraternização Universal' },
  { mmdd: '04-21', name: 'Tiradentes' },
  { mmdd: '05-01', name: 'Dia do Trabalho' },
  { mmdd: '09-07', name: 'Independência do Brasil' },
  { mmdd: '10-12', name: 'Nossa Senhora Aparecida' },
  { mmdd: '11-02', name: 'Finados' },
  { mmdd: '11-15', name: 'Proclamação da República' },
  { mmdd: '11-20', name: 'Dia Nacional de Zumbi e da Consciência Negra' },
  { mmdd: '12-25', name: 'Natal' },
];

/** Domingo de Páscoa (algoritmo de Meeus/Jones/Butcher). */
export function easterSunday(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(year, month - 1, day, 12);
}

/** Feriados nacionais do ano (fixos + Sexta-feira Santa). Carnaval/Corpus Christi são pontos facultativos. */
export function brazilNationalHolidays(year: number): { date: ISODate; name: string }[] {
  const list = BR_FIXED_HOLIDAYS.map((h) => ({ date: `${year}-${h.mmdd}`, name: h.name }));
  const easter = easterSunday(year);
  const gf = new Date(easter);
  gf.setDate(gf.getDate() - 2);
  const iso = `${gf.getFullYear()}-${String(gf.getMonth() + 1).padStart(2, '0')}-${String(gf.getDate()).padStart(2, '0')}`;
  list.push({ date: iso, name: 'Sexta-feira Santa' });
  return list.sort((a, b) => a.date.localeCompare(b.date));
}
