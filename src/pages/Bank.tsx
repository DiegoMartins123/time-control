import { useMemo, useState } from 'react';
import { Ban, Plus, Trash2 } from 'lucide-react';
import { Badge, Balance, Card, Empty, Field, Modal, MonthPicker, PageHeader, Stat, Tabs, toneOf, useAction } from '../components/ui';
import { DailyBalanceChart } from '../components/charts';
import { useLedger, useMonth } from '../lib/hooks';
import { bankOverview, flagLabel, movementEffect } from '../domain/bank';
import { DAY_KIND_LABEL } from '../domain/calendar';
import { formatBRL, overtimeRate, overtimeValue } from '../domain/finance';
import { addMonths, formatDateBR, formatDuration, monthLabel, monthOf, parseDurationInput } from '../domain/time';
import type { HourMovement, MovementStatus, MovementType } from '../domain/types';
import { addMovement, deleteMovement, setMovementStatus } from '../db/repo';

const TYPE_LABEL: Record<MovementType, string> = {
  adjust_credit: 'Ajuste (crédito)',
  adjust_debit: 'Ajuste (débito)',
  compensation: 'Compensação',
  payment: 'Horas extras p/ pagamento',
};
const STATUS_LABEL: Record<MovementStatus, string> = {
  pending: 'Pendente', approved: 'Aprovada', paid: 'Paga', cancelled: 'Cancelada', applied: 'Aplicada',
};
const statusTone = (s: MovementStatus) => (s === 'paid' ? 'pos' : s === 'approved' ? 'brand' : s === 'cancelled' ? 'neg' : 'neutral') as 'pos' | 'brand' | 'neg' | 'neutral';

interface Row {
  key: string;
  date: string;
  type: string;
  minutes: number;
  justification: string;
  status: string;
  origin: string;
  movement?: HourMovement;
}

export default function BankPage() {
  const ctx = useLedger();
  const [month, setMonth] = useState(() => monthOf(new Date().toISOString().slice(0, 10)));
  const res = useMonth(ctx, month);
  const run = useAction();
  const [tab, setTab] = useState<'all' | 'manual' | 'payments'>('all');
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ type: 'compensation' as MovementType, date: '', hours: '', justification: '', competence: '', percent: '50', target: 'final' as 'advance' | 'final' });

  const overview = useMemo(() => (ctx ? bankOverview(ctx) : null), [ctx]);
  if (!ctx || !res || !overview) return null;
  const s = res.summary;
  const fin = ctx.settings.finance;
  const rate = overtimeRate(fin.grossSalary, fin.divisor, fin.overtimePercent);

  const rows: Row[] = [];
  if (tab === 'all') {
    for (const d of res.days) {
      const bal = d.credit - d.debit;
      if (d.counted && bal !== 0) {
        rows.push({ key: `d${d.date}`, date: d.date, type: bal > 0 ? 'Crédito' : d.flag === 'absence' ? 'Falta' : 'Débito', minutes: bal, justification: d.entry?.notes || DAY_KIND_LABEL[d.info.kind], status: 'Aplicada', origin: 'Ponto' });
      }
      if (d.compensation > 0) {
        rows.push({ key: `c${d.date}`, date: d.date, type: 'Compensação', minutes: -d.compensation, justification: d.info.kind === 'compensation' ? d.info.label : 'Débito compensado', status: 'Aplicada', origin: d.info.kind === 'compensation' ? 'Calendário' : 'Ponto' });
      }
    }
  }
  for (const m of tab === 'payments' ? ctx.movements.filter((x) => x.type === 'payment') : res.movements) {
    rows.push({
      key: m.id, date: m.date, type: TYPE_LABEL[m.type], minutes: movementEffect(m) || (m.type === 'adjust_credit' ? m.minutes : -m.minutes),
      justification: m.justification + (m.competence ? ` · competência ${m.competence}${m.target === 'advance' ? ' (adiantamento)' : ''}` : ''),
      status: STATUS_LABEL[m.status], origin: 'Manual', movement: m,
    });
  }
  rows.sort((a, b) => b.date.localeCompare(a.date));

  const openAdd = (type: MovementType) => {
    setForm({ type, date: ctx.today, hours: '', justification: '', competence: monthOf(ctx.today), percent: String(fin.overtimePercent), target: fin.includeOvertimeInAdvance ? 'advance' : 'final' });
    setAdding(true);
  };

  const submit = () =>
    run(async () => {
      const minutes = parseDurationInput(form.hours);
      if (minutes == null || minutes <= 0) throw new Error('Informe as horas (ex.: 1:30).');
      await addMovement({
        type: form.type, date: form.date, minutes, justification: form.justification,
        ...(form.type === 'payment' ? { competence: form.competence, percent: Number(form.percent), target: form.target } : {}),
      }, ctx.today);
      setAdding(false);
    }, 'Movimentação registrada.');

  const formMinutes = parseDurationInput(form.hours) ?? 0;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Banco de horas"
        subtitle="Créditos, débitos, compensações e horas pagas"
        actions={<>
          <button className="btn-ghost" onClick={() => openAdd('compensation')}><Plus size={16} /> Compensação</button>
          <button className="btn-primary" onClick={() => openAdd('payment')}><Plus size={16} /> Aprovar p/ pagamento</button>
        </>}
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
        <Stat label="Saldo atual" value={formatDuration(overview.balance, { sign: true })} tone={toneOf(overview.balance)} />
        <Stat label="Positivas disponíveis" value={formatDuration(overview.positiveAvailable)} tone="pos" hint={formatBRL(overtimeValue(overview.positiveAvailable, rate))} />
        <Stat label="Horas negativas" value={formatDuration(overview.negative)} tone={overview.negative ? 'neg' : 'neutral'} />
        <Stat label="Compensadas" value={formatDuration(overview.compensatedTotal)} />
        <Stat label="Aprovadas p/ pagar" value={formatDuration(overview.approvedPending)} tone="brand" />
        <Stat label="Já pagas" value={formatDuration(overview.paidTotal)} />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <MonthPicker month={month} onChange={setMonth} />
        {res.isClosed && <Badge tone="warn">Mês fechado — valores do fechamento</Badge>}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title={`Resumo — ${monthLabel(month)}`}>
          <dl className="space-y-2 text-sm">
            {[
              ['Saldo anterior', <Balance key="a" minutes={s.previousBalance} />, `transportado de ${monthLabel(addMonths(month, -1))}`],
              ['Créditos do mês', <span key="b" className="num text-pos">{s.credits ? "+" : ""}{formatDuration(s.credits)}</span>],
              ['Débitos do mês', <span key="c" className="num text-neg">{s.debits ? "-" : ""}{formatDuration(s.debits)}</span>],
              ['Compensações', <span key="d" className="num">{s.compensations ? "-" : ""}{formatDuration(s.compensations)}</span>],
              ['Horas pagas / aprovadas', <span key="e" className="num">{s.paidMinutes ? "-" : ""}{formatDuration(s.paidMinutes)}</span>],
            ].map(([k, v, h]) => (
              <div key={String(k)} className="flex items-center justify-between">
                <dt className="text-muted">{k}{h && <span className="block text-[11px]">{h}</span>}</dt>
                <dd>{v}</dd>
              </div>
            ))}
            <div className="flex items-center justify-between border-t border-line pt-2 font-semibold">
              <dt>Saldo atual</dt>
              <dd><Balance minutes={s.finalBalance} /></dd>
            </div>
          </dl>
        </Card>
        <Card title="Saldo diário" className="lg:col-span-2">
          <DailyBalanceChart data={res.days.filter((d) => d.counted).map((d) => ({ label: d.date.slice(8), balance: d.credit - d.debit - d.compensation }))} />
        </Card>
      </div>

      <Card title="Movimentações">
        <Tabs value={tab} onChange={setTab} items={[{ value: 'all', label: 'Todas do mês' }, { value: 'manual', label: 'Manuais do mês' }, { value: 'payments', label: 'Pagamentos (todos)' }]} />
        {rows.length === 0 ? <Empty>Nenhuma movimentação.</Empty> : (
          <div className="-mx-4 overflow-x-auto">
            <table className="tbl">
              <thead><tr><th>Data</th><th>Tipo</th><th>Horas</th><th>Justificativa</th><th>Status</th><th>Origem</th><th /></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.key}>
                    <td>{formatDateBR(r.date)}</td>
                    <td>{r.type}</td>
                    <td><Balance minutes={r.minutes} /></td>
                    <td className="max-w-64 truncate text-muted" title={r.justification}>{r.justification}</td>
                    <td>{r.movement ? <Badge tone={statusTone(r.movement.status)}>{r.status}</Badge> : <Badge>{r.status}</Badge>}</td>
                    <td className="text-muted">{r.origin}</td>
                    <td className="text-right">
                      {r.movement && r.movement.status !== 'paid' && r.movement.status !== 'cancelled' && (
                        <span className="inline-flex gap-1">
                          <button className="rounded-lg p-1.5 text-muted hover:bg-panel-2" title="Cancelar" onClick={() => run(() => setMovementStatus(r.movement!.id, 'cancelled'), 'Movimentação cancelada.')}><Ban size={15} /></button>
                          <button className="rounded-lg p-1.5 text-neg hover:bg-panel-2" title="Excluir" onClick={() => confirm('Excluir movimentação?') && run(() => deleteMovement(r.movement!.id), 'Excluída.')}><Trash2 size={15} /></button>
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          <button className="btn-ghost" onClick={() => openAdd('adjust_credit')}><Plus size={14} /> Ajuste de crédito</button>
          <button className="btn-ghost" onClick={() => openAdd('adjust_debit')}><Plus size={14} /> Ajuste de débito</button>
        </div>
      </Card>

      <Modal open={adding} onClose={() => setAdding(false)} title="Nova movimentação">
        <div className="space-y-3">
          <Field label="Tipo">
            <select className="input" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as MovementType })}>
              {(Object.keys(TYPE_LABEL) as MovementType[]).map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Data"><input type="date" className="input" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></Field>
            <Field label="Horas" hint="Ex.: 1:30, 2h, 0:45"><input className="input num" value={form.hours} onChange={(e) => setForm({ ...form, hours: e.target.value })} placeholder="0:00" /></Field>
          </div>
          {form.type === 'payment' && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Competência"><input type="month" className="input" value={form.competence} onChange={(e) => setForm({ ...form, competence: e.target.value })} /></Field>
                <Field label="Adicional (%)"><input type="number" className="input" value={form.percent} onChange={(e) => setForm({ ...form, percent: e.target.value })} /></Field>
              </div>
              <Field label="Incluir em">
                <select className="input" value={form.target} onChange={(e) => setForm({ ...form, target: e.target.value as 'advance' | 'final' })}>
                  <option value="final">Pagamento final</option>
                  <option value="advance">Adiantamento (dia {fin.advanceDay})</option>
                </select>
              </Field>
              <p className="text-xs text-muted">
                Valor estimado: <span className="num text-slate-200">{formatBRL(overtimeValue(formatMinutesSafe(formMinutes), overtimeRate(fin.grossSalary, fin.divisor, Number(form.percent) || 0)))}</span>.
                As horas saem do banco agora e entram em um único pagamento — nunca em dois.
              </p>
            </>
          )}
          {(form.type === 'compensation' || form.type === 'payment') && (
            <p className="text-xs text-muted">Disponível: {formatDuration(overview.positiveAvailable)}</p>
          )}
          <Field label="Justificativa *"><input className="input" value={form.justification} onChange={(e) => setForm({ ...form, justification: e.target.value })} /></Field>
          <button className="btn-primary w-full" onClick={submit}>Registrar</button>
        </div>
      </Modal>
      {res.days.some((d) => d.flag === 'incomplete') && <p className="text-xs text-warn">Dias com {flagLabel('incomplete').toLowerCase()} não entram no saldo até serem corrigidos.</p>}
    </div>
  );
}

function formatMinutesSafe(m: number) {
  return Number.isFinite(m) && m > 0 ? m : 0;
}
