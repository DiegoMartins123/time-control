import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/db/db';
import {
  addMovement, closeMonth, confirmReceipt, deleteMovement, ensureSettings, getEntry, getOrCreatePayment, loadLedgerContext,
  logNotification, registerMark, reopenMonth, saveEntry, saveOverride, savePayment, setMovementStatus,
} from '../src/db/repo';
import { computeMonth } from '../src/domain/bank';
import { createDefaultSettings } from '../src/domain/defaults';
import { alarmsForDate, dueAlarms } from '../src/notifications/alarms';
import { exportBackup, importBackup } from '../src/lib/backup';

async function reset(start = '2026-11-01') {
  await Promise.all(db.tables.map((t) => t.clear()));
  const s = createDefaultSettings('2026-12-09');
  s.schedule.startDate = start;
  await db.settings.put(s);
}

const full = { entry: '07:00', lunchOut: '11:00', lunchIn: '12:00', exit: '17:00', notes: '', debitAsCompensation: false };

describe('Persistência e prevenção de duplicidade', () => {
  beforeEach(() => reset());

  it('configurações iniciais são criadas uma única vez', async () => {
    await db.settings.clear();
    const a = await ensureSettings();
    const b = await ensureSettings();
    expect(a.schedule.dailyMinutes).toBe(528);
    expect(a.finance.grossSalary).toBe(3200);
    expect(b.updatedAt).toBe(a.updatedAt);
  });

  it('marcação duplicada é bloqueada e há um único registro por dia', async () => {
    await registerMark('2026-12-01', 'entry', '07:00');
    await expect(registerMark('2026-12-01', 'entry', '07:05')).rejects.toThrow(/já registrada/);
    await expect(registerMark('2026-12-01', 'lunchOut', '07:00')).rejects.toThrow(/duplicada|igual/);
    await registerMark('2026-12-01', 'lunchOut', '11:00');
    expect(await db.entries.where('date').equals('2026-12-01').count()).toBe(1);
  });

  it('correção exige justificativa e fica registrada no histórico', async () => {
    await saveEntry('2026-12-01', full, '');
    await expect(saveEntry('2026-12-01', { ...full, exit: '17:30' }, '')).rejects.toThrow(/justificativa/);
    await saveEntry('2026-12-01', { ...full, exit: '17:30' }, 'Esqueci de registrar');
    const e = await getEntry('2026-12-01');
    expect(e?.exit).toBe('17:30');
    expect(e?.corrections).toHaveLength(1);
    expect(e?.corrections[0]).toMatchObject({ field: 'exit', from: '17:00', to: '17:30', reason: 'Esqueci de registrar' });
  });

  it('mês fechado bloqueia alterações até ser reaberto com autorização', async () => {
    await saveEntry('2026-11-02', full, '');
    await closeMonth('2026-11', '2026-12-09');
    await expect(saveEntry('2026-11-03', full, '')).rejects.toThrow(/fechado/);
    await expect(reopenMonth('2026-11', '2026-12-09', 'Correção', 'errado')).rejects.toThrow(/REABRIR/);
    await reopenMonth('2026-11', '2026-12-09', 'Correção de ponto', 'REABRIR');
    await saveEntry('2026-11-03', full, '');
    const c = await db.closings.where('month').equals('2026-11').first();
    expect(c?.status).toBe('reopened');
    expect(c?.history.map((h) => h.action)).toEqual(['closed', 'reopened']);
  });

  it('saldo do mês fechado é transportado para o mês seguinte', async () => {
    await saveEntry('2026-11-02', full, ''); // +12
    await closeMonth('2026-11', '2026-12-09');
    const ctx = await loadLedgerContext('2026-12-09');
    expect(computeMonth('2026-12', ctx).summary.previousBalance).toBe(12);
  });

  it('pagamento não pode exceder o saldo; horas pagas não são alteradas nem recontadas', async () => {
    await saveEntry('2026-12-01', { ...full, exit: '18:48' }, ''); // +120
    await expect(addMovement({ type: 'payment', date: '2026-12-09', minutes: 180, justification: 'Hora extra', competence: '2026-12', percent: 50, target: 'final' }, '2026-12-09')).rejects.toThrow(/insuficiente/);
    const m = await addMovement({ type: 'payment', date: '2026-12-09', minutes: 120, justification: 'Hora extra', competence: '2026-12', percent: 50, target: 'final' }, '2026-12-09');
    expect(m.status).toBe('approved');
    // saldo zerado: nova compensação é bloqueada
    await expect(addMovement({ type: 'compensation', date: '2026-12-09', minutes: 10, justification: 'saída' }, '2026-12-09')).rejects.toThrow(/insuficiente/);

    await getOrCreatePayment('2026-12');
    await confirmReceipt('2026-12', 'final', 2000);
    expect((await db.movements.get(m.id))?.status).toBe('paid');
    await expect(setMovementStatus(m.id, 'approved')).rejects.toThrow(/pagas/);
    await expect(deleteMovement(m.id)).rejects.toThrow(/pagas/);
    const ctx = await loadLedgerContext('2026-12-09');
    expect(computeMonth('2026-12', ctx).summary.finalBalance).toBe(0);
  });

  it('extras do adiantamento ficam pagas no dia 15 e não no final', async () => {
    await saveEntry('2026-12-01', { ...full, exit: '18:48' }, '');
    const adv = await addMovement({ type: 'payment', date: '2026-12-02', minutes: 60, justification: 'Hora extra', competence: '2026-12', percent: 50, target: 'advance' }, '2026-12-09');
    const fin = await addMovement({ type: 'payment', date: '2026-12-02', minutes: 60, justification: 'Hora extra', competence: '2026-12', percent: 50, target: 'final' }, '2026-12-09');
    const p = await getOrCreatePayment('2026-12');
    await savePayment({ ...p, includeOvertimeInAdvance: true });
    await confirmReceipt('2026-12', 'advance', 1301.82);
    expect((await db.movements.get(adv.id))?.status).toBe('paid');
    expect((await db.movements.get(fin.id))?.status).toBe('approved');
  });

  it('notificação não é registrada duas vezes', async () => {
    const log = { date: '2026-12-09', kind: 'before' as const, scheduledFor: '16:43', firedAt: new Date().toISOString(), channel: 'web' as const };
    expect(await logNotification(log)).toBe(true);
    expect(await logNotification(log)).toBe(false);
  });

  it('backup exporta e restaura todos os dados com validação', async () => {
    await saveEntry('2026-12-01', full, '');
    await saveOverride({ date: '2026-12-25', type: 'holiday', description: 'Natal' });
    const b = JSON.parse(JSON.stringify(await exportBackup()));
    await reset();
    expect(await db.entries.count()).toBe(0);
    await importBackup(b);
    expect(await db.entries.count()).toBe(1);
    expect(await db.overrides.count()).toBe(1);
    await expect(importBackup({ app: 'x' })).rejects.toThrow(/inválido/);
  });
});

describe('Alarmes', () => {
  const s = createDefaultSettings('2026-12-09');

  it('saída 16:48 → alertas 16:43 e 16:53', () => {
    const a = alarmsForDate('2026-12-09', s);
    expect(a.map((x) => x.time)).toEqual(['16:43', '16:53']);
  });

  it('sem alarmes no fim de semana, feriado ou desativado', () => {
    expect(alarmsForDate('2026-12-12', s)).toEqual([]);
    expect(alarmsForDate('2026-12-25', s, [{ id: '1', updatedAt: '', date: '2026-12-25', type: 'holiday', description: '' }])).toEqual([]);
    expect(alarmsForDate('2026-12-09', { ...s, alarms: { ...s.alarms, enabled: false } })).toEqual([]);
  });

  it('minutos e horário por dia da semana configuráveis', () => {
    const c = { ...s, alarms: { ...s.alarms, beforeMinutes: 10, afterMinutes: 15, perWeekdayExit: { 5: '16:00' } } };
    expect(alarmsForDate('2026-12-11', c).map((x) => x.time)).toEqual(['15:50', '16:15']); // sexta
    expect(alarmsForDate('2026-12-10', c).map((x) => x.time)).toEqual(['16:38', '17:03']);
  });

  it('dispara somente se não houver saída e sem duplicar', () => {
    const now = new Date(2026, 11, 9, 16, 54);
    const base = { now, settings: s, overrides: [], sentKeys: new Set<string>() };
    expect(dueAlarms({ ...base, todayEntry: undefined }).map((x) => x.kind)).toEqual(['before', 'after']);
    expect(dueAlarms({ ...base, todayEntry: undefined, sentKeys: new Set(['2026-12-09|before']) }).map((x) => x.kind)).toEqual(['after']);
    const withExit = { id: '1', updatedAt: '', createdAt: '', date: '2026-12-09', entry: '07:00', lunchOut: '11:00', lunchIn: '12:00', exit: '16:50', notes: '', debitAsCompensation: false, corrections: [] };
    expect(dueAlarms({ ...base, todayEntry: withExit })).toEqual([]);
    expect(dueAlarms({ ...base, now: new Date(2026, 11, 9, 16, 40), todayEntry: undefined })).toEqual([]);
  });
});
