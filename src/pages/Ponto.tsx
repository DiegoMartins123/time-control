import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Clock, History, Lock, Pencil, Save, Trash2 } from 'lucide-react';
import { Badge, Balance, Card, Empty, Field, Modal, PageHeader, Toggle, cx, useAction } from '../components/ui';
import { useClock, useLedger } from '../lib/hooks';
import { computeDay, flagLabel, isMonthLocked, type DayFlag } from '../domain/bank';
import { DAY_KIND_LABEL } from '../domain/calendar';
import { MARK_FIELDS, MARK_LABELS, computeWorked } from '../domain/journey';
import { addDays, formatDateBR, formatDuration, nowHHmm, WEEKDAY_LONG, WEEKDAY_SHORT, weekdayOf } from '../domain/time';
import type { MarkField } from '../domain/types';
import { deleteEntry, registerMark, saveEntry } from '../db/repo';
import { rescheduleAlarms } from '../notifications/service';

const flagTone = (f: DayFlag) => (f === 'ok' ? 'pos' : f === 'incomplete' || f === 'invalid' || f === 'missing' || f === 'absence' ? 'warn' : 'neutral') as 'pos' | 'warn' | 'neutral';

export default function PontoPage() {
  const ctx = useLedger();
  const clock = useClock();
  const [params, setParams] = useSearchParams();
  const today = ctx?.today ?? '';
  const date = params.get('date') ?? today;
  const setDate = (d: string) => setParams({ date: d });
  const run = useAction();
  const [editing, setEditing] = useState(false);

  const day = useMemo(() => (ctx && date ? computeDay(date, ctx) : null), [ctx, date]);
  const entry = day?.entry ?? null;

  const [form, setForm] = useState({ entry: '', lunchOut: '', lunchIn: '', exit: '', notes: '', debitAsCompensation: false, reason: '' });
  useEffect(() => {
    setForm({
      entry: entry?.entry ?? '', lunchOut: entry?.lunchOut ?? '', lunchIn: entry?.lunchIn ?? '', exit: entry?.exit ?? '',
      notes: entry?.notes ?? '', debitAsCompensation: entry?.debitAsCompensation ?? false, reason: '',
    });
  }, [entry, date]);

  if (!ctx || !day) return null;
  const locked = isMonthLocked(date, ctx.closings);
  const isToday = date === today;
  const live = computeWorked(entry ?? { entry: null, lunchOut: null, lunchIn: null, exit: null });
  const changingExisting = !!entry && MARK_FIELDS.some((f) => entry[f] && entry[f] !== (form[f] || null));

  const punch = (f: MarkField) =>
    run(async () => {
      await registerMark(date, f, nowHHmm());
      await rescheduleAlarms();
    }, `${MARK_LABELS[f]} registrada às ${nowHHmm()}`);

  const save = () =>
    run(async () => {
      await saveEntry(date, { entry: form.entry || null, lunchOut: form.lunchOut || null, lunchIn: form.lunchIn || null, exit: form.exit || null, notes: form.notes, debitAsCompensation: form.debitAsCompensation }, form.reason);
      await rescheduleAlarms();
      setEditing(false);
    }, 'Registro salvo.');

  const remove = () => {
    const reason = prompt('Justificativa para excluir o registro deste dia:');
    if (reason == null) return;
    void run(async () => {
      await deleteEntry(date, reason);
      setEditing(false);
    }, 'Registro excluído.');
  };

  // Pendências (mês corrente + anterior)
  const pendings: { date: string; flag: DayFlag }[] = [];
  for (let d = addDays(today, -1), i = 0; i < 62; i++, d = addDays(d, -1)) {
    const r = computeDay(d, ctx);
    if (r.flag === 'before_start') break;
    if (r.flag === 'incomplete' || r.flag === 'invalid' || r.flag === 'missing') pendings.push({ date: d, flag: r.flag });
  }
  const history = [...ctx.entries.values()].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 30);

  return (
    <div className="space-y-4">
      <PageHeader title="Controle de ponto" subtitle="Registre as quatro marcações da jornada" />

      <div className="flex items-center justify-between gap-2">
        <button className="btn-ghost px-3" onClick={() => setDate(addDays(date, -1))} aria-label="Dia anterior"><ChevronLeft size={18} /></button>
        <label className="flex-1 text-center">
          <div className="text-sm font-medium">{WEEKDAY_LONG[weekdayOf(date)]}, {formatDateBR(date)}</div>
          <input type="date" value={date} max={addDays(today, 60)} onChange={(e) => e.target.value && setDate(e.target.value)} className="mt-1 bg-transparent text-center text-xs text-muted" />
        </label>
        <button className="btn-ghost px-3" onClick={() => setDate(addDays(date, 1))} aria-label="Próximo dia"><ChevronRight size={18} /></button>
      </div>

      <Card>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={day.info.expected ? 'brand' : 'neutral'}>{day.info.override ? day.info.label : DAY_KIND_LABEL[day.info.kind]}</Badge>
            {flagLabel(day.flag) && <Badge tone={flagTone(day.flag)}>{flagLabel(day.flag)}</Badge>}
            {locked && <Badge tone="warn"><Lock size={11} className="mr-1" /> Mês fechado</Badge>}
            {live.crossesMidnight && <Badge tone="neutral">Virada de dia</Badge>}
          </div>
          {isToday && <div className="num text-3xl font-semibold tracking-tight">{clock.toLocaleTimeString('pt-BR')}</div>}
        </div>

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {MARK_FIELDS.map((f, i) => {
            const value = entry?.[f];
            const prevDone = MARK_FIELDS.slice(0, i).every((p) => entry?.[p]);
            return (
              <div key={f} className={cx('rounded-2xl border p-4', value ? 'border-brand/40 bg-brand/5' : 'border-line')}>
                <div className="text-xs uppercase tracking-wide text-muted">{i + 1}. {MARK_LABELS[f]}</div>
                <div className="num mt-1 text-2xl font-semibold">{value ?? '--:--'}</div>
                {!value && isToday && !locked && (
                  <button className={cx('mt-3 w-full', prevDone ? 'btn-primary' : 'btn-ghost')} onClick={() => punch(f)}>
                    <Clock size={16} /> Registrar
                  </button>
                )}
              </div>
            );
          })}
        </div>

        <div className="mt-4 grid grid-cols-3 gap-3 border-t border-line pt-4 text-center text-sm">
          <div><div className="text-muted">Trabalhado</div><div className="num text-lg font-semibold">{formatDuration(live.worked)}</div></div>
          <div><div className="text-muted">Previsto</div><div className="num text-lg font-semibold">{formatDuration(day.info.expected)}</div></div>
          <div><div className="text-muted">Saldo</div><div className="text-lg font-semibold">{day.counted ? <Balance minutes={day.credit - day.debit - day.compensation} /> : <span className="text-muted">—</span>}</div></div>
        </div>
        {entry?.notes && <p className="mt-3 text-sm text-muted">Obs.: {entry.notes}</p>}

        <div className="mt-4 flex flex-wrap gap-2">
          <button className="btn-ghost" disabled={locked} onClick={() => setEditing(true)}><Pencil size={16} /> {entry ? 'Corrigir / editar' : 'Lançar manualmente'}</button>
          {entry && <button className="btn-danger" disabled={locked} onClick={remove}><Trash2 size={16} /> Excluir</button>}
        </div>
      </Card>

      {entry && entry.corrections.length > 0 && (
        <Card title={<span className="flex items-center gap-2"><History size={16} /> Histórico de correções</span>}>
          <ul className="space-y-2 text-sm">
            {[...entry.corrections].reverse().map((c, i) => (
              <li key={i} className="rounded-lg border border-line px-3 py-2">
                <span className="text-muted">{new Date(c.at).toLocaleString('pt-BR')} · </span>
                {c.field in MARK_LABELS ? MARK_LABELS[c.field as MarkField] : c.field}: <span className="num">{c.from ?? '—'}</span> → <span className="num">{c.to ?? '—'}</span>
                <div className="text-xs text-muted">Justificativa: {c.reason}</div>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Pendências">
          {pendings.length === 0 ? <Empty>Nenhum registro incompleto.</Empty> : (
            <ul className="divide-y divide-line text-sm">
              {pendings.map((p) => (
                <li key={p.date}>
                  <button className="flex w-full items-center justify-between py-2 text-left" onClick={() => setDate(p.date)}>
                    <span>{WEEKDAY_SHORT[weekdayOf(p.date)]} {formatDateBR(p.date)}</span>
                    <Badge tone="warn">{flagLabel(p.flag)}</Badge>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Histórico recente">
          {history.length === 0 ? <Empty>Nenhum registro ainda.</Empty> : (
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead><tr><th>Data</th><th>Marcações</th><th>Total</th><th>Saldo</th></tr></thead>
                <tbody>
                  {history.map((e) => {
                    const r = computeDay(e.date, ctx);
                    return (
                      <tr key={e.id} className="cursor-pointer hover:bg-panel-2" onClick={() => setDate(e.date)}>
                        <td>{WEEKDAY_SHORT[weekdayOf(e.date)]} {formatDateBR(e.date).slice(0, 5)}{isMonthLocked(e.date, ctx.closings) && <Lock size={11} className="ml-1 inline text-muted" />}</td>
                        <td className="num text-muted">{MARK_FIELDS.map((f) => e[f] ?? '--:--').join(' · ')}</td>
                        <td className="num">{formatDuration(r.worked)}</td>
                        <td>{r.counted ? <Balance minutes={r.credit - r.debit - r.compensation} /> : <span className="text-warn">{flagLabel(r.flag) || '—'}</span>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>

      <Modal open={editing} onClose={() => setEditing(false)} title={`${entry ? 'Corrigir' : 'Lançar'} — ${formatDateBR(date)}`}>
        <div className="grid grid-cols-2 gap-3">
          {MARK_FIELDS.map((f) => (
            <Field key={f} label={MARK_LABELS[f]}>
              <input type="time" className="input num" value={form[f]} onChange={(e) => setForm({ ...form, [f]: e.target.value })} />
            </Field>
          ))}
        </div>
        <div className="mt-3 space-y-3">
          <Field label="Observações">
            <textarea className="input" rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </Field>
          <Toggle checked={form.debitAsCompensation} onChange={(v) => setForm({ ...form, debitAsCompensation: v })} label="Débito do dia é compensação" hint="Usa horas positivas do banco (não conta como hora negativa)." />
          {changingExisting && (
            <Field label="Justificativa da correção *" hint="Obrigatória ao alterar marcações já registradas. Fica no histórico.">
              <input className="input" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} placeholder="Ex.: esqueci de registrar a saída" />
            </Field>
          )}
          <p className="text-xs text-muted">Saídas após a meia-noite são reconhecidas automaticamente (virada de dia). Deixe em branco as marcações não realizadas.</p>
          <button className="btn-primary w-full" onClick={save}><Save size={16} /> Salvar</button>
        </div>
      </Modal>
    </div>
  );
}
