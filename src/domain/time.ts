/**
 * Utilitários de tempo — tudo em minutos inteiros.
 */
import type { HHmm, ISODate, MonthKey, Weekday } from './types';

const HHMM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isValidHHmm(v: unknown): v is HHmm {
  return typeof v === 'string' && HHMM_RE.test(v);
}

/** '07:30' -> 450 */
export function toMinutes(hhmm: HHmm): number {
  const m = HHMM_RE.exec(hhmm);
  if (!m) throw new Error(`Horário inválido: ${hhmm}`);
  return Number(m[1]) * 60 + Number(m[2]);
}

/** 450 -> '07:30' (mod 24h) */
export function fromMinutes(total: number): HHmm {
  const t = ((Math.round(total) % 1440) + 1440) % 1440;
  const h = Math.floor(t / 60);
  const m = t % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** Duração em minutos -> '8h48', '-0h18', '+0h12' (sign=true). */
export function formatDuration(minutes: number, opts: { sign?: boolean } = {}): string {
  const neg = minutes < 0;
  const abs = Math.abs(Math.round(minutes));
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  const body = `${h}h${String(m).padStart(2, '0')}`;
  if (neg) return `-${body}`;
  return opts.sign && minutes > 0 ? `+${body}` : body;
}

/** Converte horas decimais (8.8) em minutos (528). 8,8 h = 8h48. */
export function decimalHoursToMinutes(hours: number): number {
  return Math.round(hours * 60);
}

/** Converte '8:48', '8h48', '8.8' ou '528m' em minutos. */
export function parseDurationInput(input: string): number | null {
  const s = input.trim().toLowerCase().replace(',', '.');
  if (!s) return null;
  let m = /^(-?)(\d+)\s*[h:]\s*(\d{1,2})?\s*m?$/.exec(s);
  if (m) {
    const total = Number(m[2]) * 60 + Number(m[3] ?? 0);
    return m[1] ? -total : total;
  }
  m = /^(-?\d+)\s*m(in)?$/.exec(s);
  if (m) return Number(m[1]);
  const n = Number(s);
  if (Number.isFinite(n)) return decimalHoursToMinutes(n);
  return null;
}

export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** Date -> 'YYYY-MM-DD' no fuso local. */
export function toISODate(d: Date): ISODate {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** 'YYYY-MM-DD' -> Date local ao meio-dia (evita problemas de horário de verão). */
export function parseISODate(iso: ISODate): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d, 12, 0, 0, 0);
}

export function todayISO(now: Date = new Date()): ISODate {
  return toISODate(now);
}

export function nowHHmm(now: Date = new Date()): HHmm {
  return `${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
}

export function weekdayOf(iso: ISODate): Weekday {
  return parseISODate(iso).getDay() as Weekday;
}

export function monthOf(iso: ISODate): MonthKey {
  return iso.slice(0, 7);
}

export function addDays(iso: ISODate, days: number): ISODate {
  const d = parseISODate(iso);
  d.setDate(d.getDate() + days);
  return toISODate(d);
}

export function addMonths(month: MonthKey, delta: number): MonthKey {
  const [y, m] = month.split('-').map(Number);
  const idx = y * 12 + (m - 1) + delta;
  return `${Math.floor(idx / 12)}-${pad2((idx % 12) + 1)}`;
}

export function daysInMonth(month: MonthKey): number {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m, 0).getDate();
}

/** Lista de datas ISO do mês. */
export function monthDates(month: MonthKey): ISODate[] {
  const n = daysInMonth(month);
  return Array.from({ length: n }, (_, i) => `${month}-${pad2(i + 1)}`);
}

export function firstDayOfMonth(month: MonthKey): ISODate {
  return `${month}-01`;
}

export function lastDayOfMonth(month: MonthKey): ISODate {
  return `${month}-${pad2(daysInMonth(month))}`;
}

/** Segunda-feira da semana da data (semanas seg–dom). */
export function weekStart(iso: ISODate): ISODate {
  const wd = weekdayOf(iso);
  const delta = wd === 0 ? -6 : 1 - wd;
  return addDays(iso, delta);
}

export const WEEKDAY_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
export const WEEKDAY_LONG = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'];
export const MONTH_NAMES = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];

export function monthLabel(month: MonthKey): string {
  const [y, m] = month.split('-').map(Number);
  return `${MONTH_NAMES[m - 1]} ${y}`;
}

export function formatDateBR(iso: ISODate): string {
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

export function uuid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

export function nowISO(): string {
  return new Date().toISOString();
}
