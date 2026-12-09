import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Card, Field, PageHeader, Stat, cx } from '../components/ui';
import { useLedger } from '../lib/hooks';
import { bankOverview, totalsOfMovements } from '../domain/bank';
import { formatBRL, formatRate, hourlyRate, overtimeRate, overtimeTable, overtimeValue } from '../domain/finance';
import { formatDuration } from '../domain/time';

const PRESETS = [50, 60, 100];

export default function CalculatorPage() {
  const ctx = useLedger();
  const [percent, setPercent] = useState<number | null>(null);
  const [custom, setCustom] = useState('');
  const [hours, setHours] = useState('1');
  const [minutes, setMinutes] = useState('30');
  const [salary, setSalary] = useState<string | null>(null);
  const [divisor, setDivisor] = useState<string | null>(null);

  if (!ctx) return null;
  const fin = ctx.settings.finance;
  const pct = percent ?? (custom !== '' ? Number(custom) : fin.overtimePercent);
  const sal = salary != null ? Number(salary) || 0 : fin.grossSalary;
  const div = divisor != null ? Number(divisor) || 1 : fin.divisor;
  const hRate = hourlyRate(sal, div);
  const oRate = overtimeRate(sal, div, pct);
  const totalMin = Math.max(0, (Number(hours) || 0) * 60 + (Number(minutes) || 0));
  const table = overtimeTable({ grossSalary: sal, divisor: div }, pct);

  const ov = bankOverview(ctx);
  const t = totalsOfMovements(ctx.movements);

  return (
    <div className="space-y-4">
      <PageHeader title="Calculadora de horas extras" subtitle="Hora normal = salário ÷ divisor · Hora extra = hora normal × (1 + adicional)" />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Hora normal" value={formatRate(hRate)} hint={`${formatBRL(sal)} ÷ ${div}`} />
        <Stat label={`Hora extra (${pct}%)`} value={formatRate(oRate)} tone="brand" hint={`${formatRate(hRate)} × ${(1 + pct / 100).toLocaleString('pt-BR')}`} />
        <Stat label="Disponível no banco" value={formatDuration(ov.positiveAvailable)} tone="pos" hint={`Potencial: ${formatBRL(overtimeValue(ov.positiveAvailable, oRate))}`} />
        <Stat label="Remuneráveis (aprovadas)" value={formatDuration(t.approvedPending)} tone="brand" hint={`A receber: ${formatBRL(overtimeValue(t.approvedPending, oRate))}`} />
      </div>
      <p className="text-xs text-muted">
        Horas <strong>disponíveis</strong> no banco não são automaticamente remuneráveis. Somente horas <strong>aprovadas para pagamento</strong> no <Link to="/banco" className="text-brand-light">Banco de horas</Link> entram na previsão financeira.
      </p>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Parâmetros da simulação">
          <div className="space-y-3">
            <div>
              <span className="label">Adicional</span>
              <div className="flex flex-wrap gap-2">
                {PRESETS.map((p) => (
                  <button key={p} className={cx('btn px-4', pct === p && custom === '' ? 'bg-brand text-white' : 'btn-ghost')} onClick={() => { setPercent(p); setCustom(''); }}>{p}%</button>
                ))}
                <input className="input w-28" type="number" min={0} placeholder="Outro %" value={custom} onChange={(e) => { setCustom(e.target.value); setPercent(null); }} />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Salário (R$)"><input className="input num" type="number" step="0.01" value={salary ?? fin.grossSalary} onChange={(e) => setSalary(e.target.value)} /></Field>
              <Field label="Divisor"><input className="input num" type="number" value={divisor ?? fin.divisor} onChange={(e) => setDivisor(e.target.value)} /></Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Horas"><input className="input num" type="number" min={0} value={hours} onChange={(e) => setHours(e.target.value)} /></Field>
              <Field label="Minutos"><input className="input num" type="number" min={0} max={59} value={minutes} onChange={(e) => setMinutes(e.target.value)} /></Field>
            </div>
            <div className="rounded-2xl border border-brand/40 bg-brand/5 p-4">
              <div className="text-xs uppercase tracking-wide text-muted">{formatDuration(totalMin)} de horas extras a {pct}%</div>
              <div className="num mt-1 text-3xl font-semibold text-brand-light">{formatBRL(overtimeValue(totalMin, oRate))}</div>
            </div>
            <button className="btn-ghost w-full" onClick={() => { setSalary(null); setDivisor(null); setPercent(null); setCustom(''); }}>Restaurar parâmetros configurados</button>
          </div>
        </Card>

        <Card title={`Tabela de referência (${pct}%)`}>
          <table className="tbl">
            <thead><tr><th>Horas extras</th><th className="text-right">Valor</th></tr></thead>
            <tbody>
              {table.map((r) => (
                <tr key={r.hours}><td>{r.hours} hora{r.hours > 1 ? 's' : ''} extra{r.hours > 1 ? 's' : ''}</td><td className="num text-right">{formatBRL(r.value)}</td></tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>
    </div>
  );
}
