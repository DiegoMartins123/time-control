import type { MonthKey, MonthlyPayment, Settings } from './types';
import { nowISO, todayISO, uuid } from './time';

/**
 * Parâmetros iniciais do usuário (todos editáveis em Configurações).
 * Jornada: 07:00–11:00 / 12:00–16:48 = 8h48 (8,8 h interpretado como 8 horas e 48 minutos = 528 min).
 */
export function createDefaultSettings(today: string = todayISO()): Settings {
  return {
    id: 'default',
    updatedAt: nowISO(),
    userName: '',
    schedule: {
      entry: '07:00',
      lunchOut: '11:00',
      lunchIn: '12:00',
      exit: '16:48',
      dailyMinutes: 528,
      workDays: [1, 2, 3, 4, 5],
      perWeekday: {},
      startDate: `${today.slice(0, 7)}-01`,
      countMissingAsAbsence: false,
    },
    tolerance: {
      perMarkMinutes: 0,
      dailyMinutes: 0,
      rounding: 'none',
      roundingStep: 5,
    },
    finance: {
      grossSalary: 3200,
      divisor: 220,
      overtimePercent: 50,
      advancePercent: 40,
      includeOvertimeInAdvance: false,
      advanceDay: 15,
      paymentDay: 0,
    },
    alarms: {
      enabled: true,
      beforeMinutes: 5,
      afterMinutes: 5,
      onlyIfNoExit: true,
      perWeekdayExit: {},
      days: [1, 2, 3, 4, 5],
    },
    security: { pinHash: '', pinSalt: '', lockOnOpen: false },
    ui: { compactTables: false, showCents: true },
  };
}

/** Cria a competência financeira do mês com snapshot dos parâmetros atuais. */
export function createMonthlyPayment(month: MonthKey, settings: Settings): MonthlyPayment {
  return {
    id: uuid(),
    updatedAt: nowISO(),
    month,
    grossSalary: settings.finance.grossSalary,
    divisor: settings.finance.divisor,
    advancePercent: settings.finance.advancePercent,
    includeOvertimeInAdvance: settings.finance.includeOvertimeInAdvance,
    advanceDiscounts: [],
    advanceReceived: null,
    advanceReceivedAt: null,
    inss: 0,
    irrf: 0,
    otherDiscounts: [],
    benefits: [],
    adjustments: [],
    finalReceived: null,
    finalReceivedAt: null,
    notes: '',
  };
}
