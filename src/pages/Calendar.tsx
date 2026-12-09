import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CalendarPlus, Clock, Trash2 } from 'lucide-react';
import { Badge, Balance, Card, Field, Modal, MonthPicker, PageHeader, cx, useAction } from '../components/ui';
import { useLedger, useMonth } from '../lib/hooks';
import { brazilNationalHolidays, DAY_KIND_LABEL, OVERRIDE_LABEL, type DayKind } from '../domain/calendar';
import { flagLabel, isMonthLocked, type DayResult } from '../domain/bank';
import { formatDateBR, formatDuration, monthOf, parseDurationInput, WEEKDAY_SHORT, weekdayOf } from '../domain/time';
import type { DayOverrideType } from '../domain/types';
import { removeOverride, saveOverride, saveOverrideRange } from '../db/repo';
import { rescheduleAlarms } from '../notifications/service';

const KIND_STYLE: Record<DayKind, string> = {
  work: 'border-line',
  rest: 'border-transparent bg-white/[0.02] text-muted',
  holiday: 'border-brand-light/40 bg-brand-light/10',
  vacation: 'border-brand/40 bg-brand/10',
  leave: 'border-slate-500/40 bg-slate-500/10',
  dayoff: 'border-slate-400/40 bg-slate-400/10',
  compensation: 'border-pos/30 bg-pos/5',
  extra_work: 'border-brand border-dashed',
};

const LEGEND: { cls: string; label: string }[] = [
  { cls: 'bg-pos', label: 'Registrado' },
  { cls: 'bg-warn', label: 'Sem registro / incompleto' },
  { cls: 'bg-brand-light', label: 'Feriado' },
  { cls: 'bg-brand', label: 'Férias' },
  { cls: 'bg-slate-400', label: 'Folga / afastamento' },
];

function dot(d: DayResult): string | null {
  if (d.flag === 'ok' && d.entry) return 'bg-pos';
  if (d.flag === 'incomplete' || d.flag === 'missing' || d.flag === 'invalid' || d.flag === 'absence') return 'bg-warn';
  if (d.flag === 'pending_today') return 'bg-brand-light';
  return null;
}

export default function CalendarPage() {
  const ctx = useLedger();
  const [month, setMonth] = useState(() => monthOf(new Date().toISOString().slice(0, 10)));
  const res = useMonth(ctx, month);
  const navigate = useNavigate();
  const run = useAction();
  const [sel, setSel] = useState<string | null>(null);
  const [form, setForm] = useState({ type: '' as DayOverrideType | '', description: '', until: '', expected: '', recurring: false });

  const selDay = useMemo(() => res?.days.find((d) => d.date === sel) ?? null, [res, sel]);
  if (!ctx || !res) return null;
  const year = Number(month.slice(0, 4));
  const lead = weekdayOf(`${month}-01`);

  const open = (date: string) => {
    const d = res.days.find((x) => x.date === date)!;
    const o = d.info.override;
    setForm({
      type: o?.type ?? '', description: o?.description ?? '', until: date,
      expected: o?.expectedMinutes != null ? formatDuration(o.expectedMinutes) : formatDuration(ctx.settings.schedule.dailyMinutes),
      recurring: !!o?.recurring,
    });
    setSel(date);
  };

  const save = () =>
    sel &&
    run(async () => {
      if (!form.type) {
        await removeOverride(sel);
      } else if (form.until && form.until > sel && form.type !== 'workday') {
        const n = await saveOverrideRange(sel, form.until, form.type, form.description);
        await rescheduleAlarms();
        setSel(null);
        return n;
      } else {
        const expected = form.type === 'workday' ? parseDurationInput(form.expected) : undefined;
        if (form.type === 'workday' && (expected == null || expected <= 0)) throw new Error('Informe a jornada prevista (ex.: 4:00).');
        await saveOverride({ date: sel, type: form.type, description: form.description, expectedMinutes: expected ?? undefined, recurring: form.type === 'holiday' ? form.recurring : undefined });
      }
      await rescheduleAlarms();
      setSel(null);
    }, 'Calendário atualizado.');

  const importHolidays = () =>
    run(async () => {
      let n = 0;
      for (const h of brazilNationalHolidays(year)) {
        if (isMonthLocked(h.date, ctx.closings)) continue;
        await saveOverride({ date: h.date, type: 'holiday', description: h.name });
        n++;
      }
      await rescheduleAlarms();
      return n;
    }, `Feriados nacionais de ${year} cadastrados.`);

  const overridesInMonth = res.days.filter((d) => d.info.override);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Calendário"
        subtitle="Escala 5x2 · toque em um dia para registrar ou definir exceções"
        actions={<button className="btn-ghost" onClick={importHolidays}><CalendarPlus size={16} /> Feriados nacionais {year}</button>}
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <MonthPicker month={month} onChange={setMonth} />
        <div className="text-sm text-muted">
          Saldo do mês: <Balance minutes={res.summary.finalBalance - res.summary.previousBalance} /> · Previsto: {formatDuration(res.expectedFullMonth)} ({res.expectedDaysFullMonth} dias)
        </div>
      </div>

      <Card className="p-2 sm:p-4">
        <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-medium uppercase tracking-wide text-muted sm:gap-2">
          {WEEKDAY_SHORT.map((w) => <div key={w} className="py-1">{w}</div>)}
        </div>
        <div className="mt-1 grid grid-cols-7 gap-1 sm:gap-2">
          {Array.from({ length: lead }).map((_, i) => <div key={`l${i}`} />)}
          {res.days.map((d) => {
            const isToday = d.date === ctx.today;
            const bal = d.credit - d.debit - d.compensation;
            const dc = dot(d);
            return (
              <button
                key={d.date}
                onClick={() => open(d.date)}
                className={cx('flex aspect-square flex-col items-start rounded-xl border p-1.5 text-left transition hover:border-brand sm:aspect-[4/3] sm:p-2', KIND_STYLE[d.info.kind], isToday && 'ring-2 ring-brand')}
              >
                <div className="flex w-full items-center justify-between">
                  <span className="num text-xs font-semibold sm:text-sm">{Number(d.date.slice(8))}</span>
                  {dc && <span className={cx('h-2 w-2 rounded-full', dc)} />}
                </div>
                <div className="mt-auto hidden w-full truncate text-[10px] text-muted sm:block">
                  {d.info.override ? d.info.label : d.entry ? formatDuration(d.worked) : ''}
                </div>
                {d.counted && bal !== 0 && <Balance minutes={bal} className="text-[10px] sm:text-xs" />}
              </button>
            );
          })}
        </div>
        <div className="mt-3 flex flex-wrap gap-3 px-1 text-xs text-muted">
          {LEGEND.map((l) => <span key={l.label} className="flex items-center gap-1.5"><span className={cx('h-2 w-2 rounded-full', l.cls)} /> {l.label}</span>)}
        </div>
      </Card>

      <Card title="Exceções do mês">
        {overridesInMonth.length === 0 ? <p className="text-sm text-muted">Nenhum feriado, férias, folga ou afastamento neste mês.</p> : (
          <ul className="divide-y divide-line text-sm">
            {overridesInMonth.map((d) => (
              <li key={d.date} className="flex items-center justify-between py-2">
                <button className="text-left" onClick={() => open(d.date)}>{WEEKDAY_SHORT[d.info.weekday]} {formatDateBR(d.date)} · {d.info.label}</button>
                <Badge tone="brand">{DAY_KIND_LABEL[d.info.kind]}</Badge>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Modal open={!!sel} onClose={() => setSel(null)} title={sel ? `${WEEKDAY_SHORT[weekdayOf(sel)]}, ${formatDateBR(sel)}` : ''}>
        {selDay && (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              <Badge tone="brand">{DAY_KIND_LABEL[selDay.info.kind]}</Badge>
              {flagLabel(selDay.flag) && <Badge tone="warn">{flagLabel(selDay.flag)}</Badge>}
              <Badge>Previsto {formatDuration(selDay.info.expected)}</Badge>
              {selDay.entry && <Badge>Trabalhado {formatDuration(selDay.worked)}</Badge>}
            </div>
            <button className="btn-primary w-full" onClick={() => navigate(`/ponto?date=${sel}`)}><Clock size={16} /> Abrir registro de ponto</button>
            {isMonthLocked(sel!, ctx.closings) ? (
              <p className="text-sm text-warn">Mês fechado — reabra o fechamento para alterar exceções.</p>
            ) : (
              <div className="space-y-3 border-t border-line pt-3">
                <Field label="Tipo do dia">
                  <select className="input" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as DayOverrideType | '' })}>
                    <option value="">Padrão da escala ({ctx.settings.schedule.workDays.includes(weekdayOf(sel!)) ? 'trabalho' : 'descanso'})</option>
                    {(Object.keys(OVERRIDE_LABEL) as DayOverrideType[]).map((t) => <option key={t} value={t}>{OVERRIDE_LABEL[t]}</option>)}
                  </select>
                </Field>
                {form.type && (
                  <Field label="Descrição">
                    <input className="input" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Ex.: Natal, férias de dezembro, atestado" />
                  </Field>
                )}
                {form.type && form.type !== 'workday' && (
                  <Field label="Até (período)" hint="Para férias/afastamentos de vários dias.">
                    <input type="date" className="input" min={sel!} value={form.until} onChange={(e) => setForm({ ...form, until: e.target.value })} />
                  </Field>
                )}
                {form.type === 'workday' && (
                  <Field label="Jornada prevista" hint="Formato 8:48, 4h00 ou 8,8">
                    <input className="input" value={form.expected} onChange={(e) => setForm({ ...form, expected: e.target.value })} />
                  </Field>
                )}
                {form.type === 'holiday' && (
                  <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.recurring} onChange={(e) => setForm({ ...form, recurring: e.target.checked })} /> Repetir todo ano</label>
                )}
                {form.type === 'compensation' && <p className="text-xs text-muted">A jornada do dia será descontada do banco de horas como compensação.</p>}
                <div className="flex gap-2">
                  <button className="btn-primary flex-1" onClick={save}>Salvar</button>
                  {selDay.info.override && (
                    <button className="btn-danger" onClick={() => run(async () => { await removeOverride(sel!); await rescheduleAlarms(); setSel(null); }, 'Exceção removida.')}><Trash2 size={16} /></button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
