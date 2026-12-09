import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { createMonthlyPayment } from '../domain/defaults';
import { computeAdvance, computeFinal, advanceDate, finalPaymentDate } from '../domain/finance';
import type { HourMovement, ISODate, MonthKey, MonthlyPayment, Settings } from '../domain/types';
import { addMonths, monthOf } from '../domain/time';

export function usePayments(): Map<MonthKey, MonthlyPayment> | undefined {
  return useLiveQuery(async () => new Map((await db.payments.toArray()).filter((p) => !p.deleted).map((p) => [p.month, p])), []);
}

/** Competência (registro salvo ou estimativa a partir das configurações atuais). */
export function paymentFor(month: MonthKey, settings: Settings, payments: Map<MonthKey, MonthlyPayment>): MonthlyPayment {
  return payments.get(month) ?? { ...createMonthlyPayment(month, settings), id: `virtual-${month}` };
}

export function financeForMonth(month: MonthKey, settings: Settings, payments: Map<MonthKey, MonthlyPayment>, movements: HourMovement[]) {
  const p = paymentFor(month, settings, payments);
  return { payment: p, advance: computeAdvance(p, movements), final: computeFinal(p, movements), saved: payments.has(month) };
}

export interface NextPayment {
  kind: 'advance' | 'final';
  date: ISODate;
  amount: number;
  month: MonthKey;
}

/** Próximo pagamento a partir de hoje (adiantamento do dia 15 ou pagamento final). */
export function nextPayment(today: ISODate, settings: Settings, payments: Map<MonthKey, MonthlyPayment>, movements: HourMovement[]): NextPayment {
  const m = monthOf(today);
  for (const month of [m, addMonths(m, 1)]) {
    const f = financeForMonth(month, settings, payments, movements);
    const ad = advanceDate(month, settings.finance);
    if (ad >= today && f.payment.advanceReceived == null) return { kind: 'advance', date: ad, amount: f.advance.total, month };
    const fd = finalPaymentDate(month, settings.finance);
    if (fd >= today && f.payment.finalReceived == null) return { kind: 'final', date: fd, amount: f.final.net, month };
  }
  const nm = addMonths(m, 1);
  const f = financeForMonth(nm, settings, payments, movements);
  return { kind: 'advance', date: advanceDate(nm, settings.finance), amount: f.advance.total, month: nm };
}
