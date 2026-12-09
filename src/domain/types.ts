/**
 * Tipos de domínio do TIME CONTROL.
 *
 * Convenções:
 *  - Datas: string ISO local 'YYYY-MM-DD'. Competências: 'YYYY-MM'.
 *  - Horários: string 'HH:mm' (24h). Os horários originais NUNCA são alterados por tolerâncias.
 *  - Durações: sempre em MINUTOS INTEIROS (evita erros de ponto flutuante).
 *  - Valores monetários: number em reais, arredondados a centavos somente na exibição/fechamento.
 *  - Todo registro persistido possui `id` (uuid), `updatedAt` (ISO) e `deleted` (soft delete p/ sincronização).
 */

export type ISODate = string; // YYYY-MM-DD
export type MonthKey = string; // YYYY-MM
export type HHmm = string; // HH:mm

export interface SyncMeta {
  id: string;
  updatedAt: string;
  deleted?: boolean;
}

/** Weekday: 0 = domingo ... 6 = sábado (igual a Date#getDay). */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export interface DaySchedule {
  entry: HHmm;
  lunchOut: HHmm;
  lunchIn: HHmm;
  exit: HHmm;
  /** Jornada diária prevista em minutos (8h48 = 528). */
  dailyMinutes: number;
}

export interface ScheduleSettings extends DaySchedule {
  /** Dias habituais de trabalho (escala 5x2 = seg–sex). */
  workDays: Weekday[];
  /** Personalização por dia da semana (opcional). */
  perWeekday: Partial<Record<Weekday, Partial<DaySchedule>>>;
  /** Data a partir da qual o controle é válido (dias anteriores não geram débito). */
  startDate: ISODate;
  /** Se true, dias úteis passados sem registro contam como falta (débito integral). */
  countMissingAsAbsence: boolean;
}

export type RoundingMode = 'none' | 'nearest' | 'down' | 'up';

export interface ToleranceSettings {
  /** Tolerância por marcação, em minutos (CLT art. 58 §1º: 5 min). Comparada ao horário previsto. */
  perMarkMinutes: number;
  /** Variação diária máxima desconsiderada (CLT: 10 min). 0 = desligado. */
  dailyMinutes: number;
  /** Arredondamento do saldo diário. */
  rounding: RoundingMode;
  /** Passo do arredondamento em minutos (ex.: 5, 10, 15). */
  roundingStep: number;
}

export interface FinanceSettings {
  grossSalary: number;
  divisor: number;
  overtimePercent: number;
  advancePercent: number;
  /** Se true, horas extras aprovadas p/ a competência podem entrar no adiantamento. */
  includeOvertimeInAdvance: boolean;
  /** Dia do adiantamento. */
  advanceDay: number;
  /** Dia do pagamento final (0 = último dia do mês). */
  paymentDay: number;
}

export interface AlarmSettings {
  enabled: boolean;
  beforeMinutes: number;
  afterMinutes: number;
  /** Só notificar se a saída final ainda não foi registrada. */
  onlyIfNoExit: boolean;
  /** Horário de saída personalizado por dia (sobrepõe a jornada). */
  perWeekdayExit: Partial<Record<Weekday, HHmm>>;
  /** Dias com alarmes ativos. */
  days: Weekday[];
}

export interface SecuritySettings {
  /** Hash SHA-256 (hex) do PIN + salt. Vazio = sem PIN. */
  pinHash: string;
  pinSalt: string;
  lockOnOpen: boolean;
}

export interface UiSettings {
  compactTables: boolean;
  showCents: boolean;
}

export interface Settings {
  id: 'default';
  updatedAt: string;
  userName: string;
  schedule: ScheduleSettings;
  tolerance: ToleranceSettings;
  finance: FinanceSettings;
  alarms: AlarmSettings;
  security: SecuritySettings;
  ui: UiSettings;
}

export type MarkField = 'entry' | 'lunchOut' | 'lunchIn' | 'exit';

export interface Correction {
  at: string;
  field: MarkField | 'notes' | 'flags';
  from: string | null;
  to: string | null;
  reason: string;
}

/** Registro de ponto — no máximo UM por data (chave única `date`). */
export interface TimeEntry extends SyncMeta {
  date: ISODate;
  entry: HHmm | null;
  lunchOut: HHmm | null;
  lunchIn: HHmm | null;
  exit: HHmm | null;
  notes: string;
  /** Se true, o débito do dia é classificado como compensação (uso de horas positivas). */
  debitAsCompensation: boolean;
  corrections: Correction[];
  createdAt: string;
}

export type DayOverrideType =
  | 'holiday' // feriado
  | 'vacation' // férias
  | 'leave' // afastamento / atestado
  | 'dayoff' // folga excepcional (abonada)
  | 'compensation' // folga compensada com banco de horas
  | 'workday'; // dia de trabalho excepcional (ex.: sábado trabalhado)

export interface DayOverride extends SyncMeta {
  date: ISODate;
  type: DayOverrideType;
  description: string;
  /** Para 'workday': jornada prevista em minutos (padrão = jornada diária). */
  expectedMinutes?: number;
  /** Feriado recorrente (mesmo dia/mês todo ano). */
  recurring?: boolean;
}

export type MovementType =
  | 'adjust_credit' // ajuste manual de crédito
  | 'adjust_debit' // ajuste manual de débito
  | 'compensation' // compensação (consumo de horas positivas)
  | 'payment'; // horas extras retiradas do banco para pagamento

export type MovementStatus = 'pending' | 'approved' | 'paid' | 'cancelled' | 'applied';

/** Movimentação manual do banco de horas (as diárias são derivadas do ponto). */
export interface HourMovement extends SyncMeta {
  date: ISODate;
  type: MovementType;
  /** Minutos SEMPRE positivos; o sinal é dado pelo tipo. */
  minutes: number;
  justification: string;
  status: MovementStatus;
  /** Para 'payment': competência (YYYY-MM) em que será paga. */
  competence?: MonthKey;
  /** Para 'payment': percentual do adicional. */
  percent?: number;
  /** Para 'payment': em qual pagamento entra — garante que não seja somada duas vezes. */
  target?: 'advance' | 'final';
  createdAt: string;
}

export interface ClosingRow {
  date: ISODate;
  weekday: string;
  entry: string;
  lunchOut: string;
  lunchIn: string;
  exit: string;
  worked: number;
  expected: number;
  balance: number;
  notes: string;
  kind: string;
}

export interface MonthSummary {
  month: MonthKey;
  expectedDays: number;
  workedDays: number;
  expectedMinutes: number;
  workedMinutes: number;
  overtimeMinutes: number;
  negativeMinutes: number;
  previousBalance: number;
  credits: number;
  debits: number;
  compensations: number;
  paidMinutes: number;
  adjustments: number;
  finalBalance: number;
  incompleteDays: number;
  missingDays: number;
}

export interface MonthClosing extends SyncMeta {
  month: MonthKey;
  status: 'closed' | 'reopened';
  closedAt: string;
  summary: MonthSummary;
  rows: ClosingRow[];
  history: { at: string; action: 'closed' | 'reopened'; reason: string }[];
}

export interface PayrollItem {
  id: string;
  label: string;
  amount: number;
}

/** Competência financeira mensal (adiantamento do dia 15 + pagamento final). */
export interface MonthlyPayment extends SyncMeta {
  month: MonthKey;
  grossSalary: number;
  divisor: number;
  advancePercent: number;
  includeOvertimeInAdvance: boolean;
  advanceDiscounts: PayrollItem[];
  advanceReceived: number | null;
  advanceReceivedAt: string | null;
  inss: number;
  irrf: number;
  otherDiscounts: PayrollItem[];
  benefits: PayrollItem[];
  adjustments: PayrollItem[];
  finalReceived: number | null;
  finalReceivedAt: string | null;
  notes: string;
}

export interface NotificationLog extends SyncMeta {
  /** Chave única `${date}|${kind}` — impede notificação duplicada. */
  key: string;
  date: ISODate;
  kind: 'before' | 'after';
  scheduledFor: string;
  firedAt: string;
  channel: 'web' | 'native' | 'sw';
}
