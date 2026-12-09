/**
 * ALARMES — cálculo dos horários e verificação de disparo (sem duplicidade).
 *
 * Saída prevista 16:48 → 1º alerta 16:43 (antes) e 2º alerta 16:53 (depois).
 * Funções puras + `checkDueAlarms`, compartilhada pela página, pelo Service Worker e pelo app nativo.
 */
import type { DayOverride, ISODate, NotificationLog, Settings, TimeEntry } from '../domain/types';
import { getDayInfo, indexOverrides, scheduleFor } from '../domain/calendar';
import { addDays, fromMinutes, parseISODate, toISODate, toMinutes, weekdayOf } from '../domain/time';

export interface AlarmSlot {
  date: ISODate;
  kind: 'before' | 'after';
  /** Minutos desde 00:00. */
  minuteOfDay: number;
  time: string;
  at: Date;
  exitTime: string;
}

export function exitTimeFor(date: ISODate, settings: Settings): string {
  const wd = weekdayOf(date);
  return settings.alarms.perWeekdayExit[wd] ?? scheduleFor(settings, wd).exit;
}

/** Alarmes do dia (vazio se desativados, dia sem jornada ou feriado/férias/folga). */
export function alarmsForDate(date: ISODate, settings: Settings, overrides: DayOverride[] = []): AlarmSlot[] {
  const a = settings.alarms;
  if (!a.enabled) return [];
  const info = getDayInfo(date, settings, indexOverrides(overrides));
  const wd = weekdayOf(date);
  const isWork = info.kind === 'work' ? a.days.includes(wd) : info.kind === 'extra_work';
  if (!isWork) return [];
  const exitTime = info.kind === 'extra_work' ? scheduleFor(settings, wd).exit : exitTimeFor(date, settings);
  const exit = toMinutes(exitTime);
  const slots: AlarmSlot[] = [];
  const make = (kind: 'before' | 'after', minuteOfDay: number): AlarmSlot => {
    const at = parseISODate(date);
    at.setHours(0, minuteOfDay, 0, 0);
    return { date, kind, minuteOfDay, time: fromMinutes(minuteOfDay), at, exitTime };
  };
  if (a.beforeMinutes >= 0) slots.push(make('before', exit - a.beforeMinutes));
  if (a.afterMinutes > 0) slots.push(make('after', exit + a.afterMinutes));
  return slots;
}

/** Próximos alarmes (N dias) — usado para agendamento nativo. */
export function upcomingAlarms(from: Date, days: number, settings: Settings, overrides: DayOverride[] = []): AlarmSlot[] {
  const start = toISODate(from);
  const out: AlarmSlot[] = [];
  for (let i = 0; i < days; i++) {
    for (const s of alarmsForDate(addDays(start, i), settings, overrides)) if (s.at > from) out.push(s);
  }
  return out;
}

export function alarmMessage(slot: AlarmSlot): { title: string; body: string } {
  return slot.kind === 'before'
    ? { title: 'TIME CONTROL — saída em breve', body: `Sua saída prevista é às ${slot.exitTime}. Prepare-se para registrar o ponto.` }
    : { title: 'TIME CONTROL — registre sua saída', body: `Saída prevista às ${slot.exitTime} e ainda não há registro de saída final.` };
}

/** Janela em que um alarme atrasado ainda é exibido (ex.: aparelho estava suspenso). */
export const ALARM_GRACE_MINUTES = 20;

export interface DueCheckInput {
  now: Date;
  settings: Settings;
  overrides: DayOverride[];
  todayEntry: TimeEntry | undefined;
  sentKeys: Set<string>;
}

/** Retorna os alarmes que devem disparar agora e ainda não foram enviados. */
export function dueAlarms({ now, settings, overrides, todayEntry, sentKeys }: DueCheckInput): AlarmSlot[] {
  const today = toISODate(now);
  const hasExit = Boolean(todayEntry && !todayEntry.deleted && todayEntry.exit);
  if (settings.alarms.onlyIfNoExit && hasExit) return [];
  const nowMin = now.getHours() * 60 + now.getMinutes();
  return alarmsForDate(today, settings, overrides).filter(
    (s) => nowMin >= s.minuteOfDay && nowMin - s.minuteOfDay <= ALARM_GRACE_MINUTES && !sentKeys.has(`${s.date}|${s.kind}`),
  );
}

export type NotificationLogInput = Omit<NotificationLog, 'id' | 'updatedAt' | 'key'>;
