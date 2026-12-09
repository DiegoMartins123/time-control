/**
 * MÓDULO FINANCEIRO — hora normal, hora extra, adiantamento (dia 15) e pagamento final.
 *
 * Hora normal  = Salário / Divisor
 * Hora extra   = Hora normal × (1 + adicional/100)
 * Valor extra  = (minutos remuneráveis / 60) × Valor da hora extra
 *
 * REGRA FUNDAMENTAL: cada aprovação de pagamento de horas extras possui um `target`
 * ('advance' ou 'final'). Extras incluídas no adiantamento NÃO são somadas no pagamento final.
 * O percentual de adiantamento é sempre uma ESTIMATIVA configurável.
 */
import type { FinanceSettings, HourMovement, ISODate, MonthKey, MonthlyPayment, PayrollItem } from './types';
import { daysInMonth, pad2 } from './time';

export function roundCents(v: number): number {
  return Math.round((v + Number.EPSILON) * 100) / 100;
}

export function hourlyRate(salary: number, divisor: number): number {
  if (divisor <= 0) throw new Error('Divisor deve ser maior que zero.');
  return salary / divisor;
}

export function overtimeRate(salary: number, divisor: number, percent: number): number {
  return hourlyRate(salary, divisor) * (1 + percent / 100);
}

export function overtimeValue(minutes: number, rate: number): number {
  return (minutes / 60) * rate;
}

export function overtimeTable(fin: Pick<FinanceSettings, 'grossSalary' | 'divisor'>, percent: number, hours = [1, 2, 5, 10, 20, 30]) {
  const rate = overtimeRate(fin.grossSalary, fin.divisor, percent);
  return hours.map((h) => ({ hours: h, value: roundCents(h * rate) }));
}

export function sumItems(items: PayrollItem[]): number {
  return items.reduce((s, i) => s + (Number.isFinite(i.amount) ? i.amount : 0), 0);
}

/** Horas extras aprovadas para pagamento na competência, por destino. */
export function overtimeForCompetence(month: MonthKey, movements: HourMovement[], target?: 'advance' | 'final') {
  return movements.filter(
    (m) => !m.deleted && m.type === 'payment' && (m.status === 'approved' || m.status === 'paid') &&
      m.competence === month && (target ? (m.target ?? 'final') === target : true),
  );
}

export function overtimeMovementValue(m: HourMovement, salary: number, divisor: number): number {
  return overtimeValue(m.minutes, overtimeRate(salary, divisor, m.percent ?? 50));
}

export interface AdvanceEstimate {
  grossSalary: number;
  percent: number;
  base: number;
  overtimeMinutes: number;
  overtimeValue: number;
  discounts: number;
  total: number;
  received: number | null;
  difference: number | null;
}

export function computeAdvance(p: MonthlyPayment, movements: HourMovement[]): AdvanceEstimate {
  const base = p.grossSalary * (p.advancePercent / 100);
  const ot = p.includeOvertimeInAdvance ? overtimeForCompetence(p.month, movements, 'advance') : [];
  const otMinutes = ot.reduce((s, m) => s + m.minutes, 0);
  const otValue = ot.reduce((s, m) => s + overtimeMovementValue(m, p.grossSalary, p.divisor), 0);
  const discounts = sumItems(p.advanceDiscounts);
  const total = roundCents(base + otValue - discounts);
  return {
    grossSalary: p.grossSalary,
    percent: p.advancePercent,
    base: roundCents(base),
    overtimeMinutes: otMinutes,
    overtimeValue: roundCents(otValue),
    discounts: roundCents(discounts),
    total,
    received: p.advanceReceived,
    difference: p.advanceReceived == null ? null : roundCents(p.advanceReceived - total),
  };
}

export interface FinalEstimate {
  grossSalary: number;
  advanceBase: number;
  advanceReceived: number;
  salaryBalance: number;
  overtimeMinutes: number;
  overtimeValue: number;
  /** Extras já pagas no adiantamento (somente informativo; NÃO somadas). */
  overtimeInAdvanceValue: number;
  benefits: number;
  adjustments: number;
  /** Diferença do adiantamento (estimado − recebido) compensada no pagamento final. */
  advanceDifference: number;
  inss: number;
  irrf: number;
  otherDiscounts: number;
  totalDiscounts: number;
  net: number;
  received: number | null;
  difference: number | null;
  /** Total da competência (adiantamento + final). */
  monthTotal: number;
}

export function computeFinal(p: MonthlyPayment, movements: HourMovement[]): FinalEstimate {
  const adv = computeAdvance(p, movements);
  // Extras do pagamento final: target 'final' + as marcadas 'advance' quando o adiantamento não as inclui.
  const finalOt = overtimeForCompetence(p.month, movements).filter(
    (m) => (m.target ?? 'final') === 'final' || !p.includeOvertimeInAdvance,
  );
  const otMinutes = finalOt.reduce((s, m) => s + m.minutes, 0);
  const otValue = finalOt.reduce((s, m) => s + overtimeMovementValue(m, p.grossSalary, p.divisor), 0);
  const advanceReceived = p.advanceReceived ?? adv.total;
  // Se recebeu menos/mais do que o estimado no adiantamento, a diferença é acertada no final.
  const advanceDifference = p.advanceReceived == null ? 0 : adv.total - p.advanceReceived;
  const salaryBalance = p.grossSalary - adv.base;
  const benefits = sumItems(p.benefits);
  const adjustments = sumItems(p.adjustments);
  const other = sumItems(p.otherDiscounts);
  const totalDiscounts = p.inss + p.irrf + other;
  const net = roundCents(salaryBalance + otValue + benefits + adjustments + advanceDifference - totalDiscounts);
  return {
    grossSalary: p.grossSalary,
    advanceBase: adv.base,
    advanceReceived: roundCents(advanceReceived),
    salaryBalance: roundCents(salaryBalance),
    overtimeMinutes: otMinutes,
    overtimeValue: roundCents(otValue),
    overtimeInAdvanceValue: adv.overtimeValue,
    benefits: roundCents(benefits),
    adjustments: roundCents(adjustments),
    advanceDifference: roundCents(advanceDifference),
    inss: roundCents(p.inss),
    irrf: roundCents(p.irrf),
    otherDiscounts: roundCents(other),
    totalDiscounts: roundCents(totalDiscounts),
    net,
    received: p.finalReceived,
    difference: p.finalReceived == null ? null : roundCents(p.finalReceived - net),
    monthTotal: roundCents(advanceReceived + net),
  };
}

export function advanceDate(month: MonthKey, fin: FinanceSettings): ISODate {
  const day = Math.min(fin.advanceDay, daysInMonth(month));
  return `${month}-${pad2(day)}`;
}

export function finalPaymentDate(month: MonthKey, fin: FinanceSettings): ISODate {
  const last = daysInMonth(month);
  const day = fin.paymentDay <= 0 ? last : Math.min(fin.paymentDay, last);
  return `${month}-${pad2(day)}`;
}

export function formatBRL(v: number): string {
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export function formatRate(v: number): string {
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 2, maximumFractionDigits: 6 });
}
