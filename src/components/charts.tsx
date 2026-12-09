/**
 * Gráficos executivos (Recharts). Paleta validada para fundo escuro (#111827):
 *  série principal #147DFF, segunda série #D0852A, referência "previsto" em linha tracejada cinza,
 *  verde/vermelho apenas para polaridade de saldo. Marcas finas, linhas de 2px, tooltip em todos.
 */
import {
  Bar, BarChart, CartesianGrid, Cell, ComposedChart, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { formatDuration } from '../domain/time';
import { formatBRL } from '../domain/finance';

export const C = { brand: '#147DFF', second: '#D0852A', ref: '#8B95A7', pos: '#22C55E', neg: '#EF4444', grid: '#1F2A3D' };

const tooltipStyle = {
  contentStyle: { background: '#111827', border: '1px solid #1F2A3D', borderRadius: 12, fontSize: 12 },
  labelStyle: { color: '#E2E8F0' },
  itemStyle: { color: '#CBD5E1' },
  cursor: { fill: 'rgba(72,160,255,0.06)', stroke: '#48A0FF', strokeWidth: 1 },
};
const hTick = (m: number) => `${Math.round(m / 60)}h`;
function hourAxis(max: number) {
  const ticks = hourTicks(max);
  return { ticks, domain: [0, ticks[ticks.length - 1]] as [number, number] };
}
/** Marcas do eixo em múltiplos inteiros de horas (2h, 4h…), para leitura limpa. */
function hourTicks(max: number): number[] {
  const hours = Math.max(1, Math.ceil(max / 60));
  const step = hours <= 10 ? 2 : hours <= 24 ? 4 : hours <= 60 ? 10 : 20;
  const top = Math.ceil(hours / step) * step;
  return Array.from({ length: top / step + 1 }, (_, i) => i * step * 60);
}

export function BankEvolutionChart({ data }: { data: { label: string; balance: number }[] }) {
  return (
    <ResponsiveContainer width="100%" height={220}>
      <LineChart data={data} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="label" tickLine={false} axisLine={false} minTickGap={16} />
        <YAxis tickLine={false} axisLine={false} tickFormatter={(m) => formatDuration(m)} width={56} />
        <ReferenceLine y={0} stroke={C.ref} strokeOpacity={0.5} />
        <Tooltip {...tooltipStyle} formatter={(v) => [formatDuration(Number(v), { sign: true }), 'Saldo acumulado']} />
        <Line type="linear" dataKey="balance" stroke={C.brand} strokeWidth={2} dot={false} activeDot={{ r: 4, stroke: '#111827', strokeWidth: 2 }} />
      </LineChart>
    </ResponsiveContainer>
  );
}

export function DailyHoursChart({ data }: { data: { label: string; worked: number; expected: number }[] }) {
  return (
    <ResponsiveContainer width="100%" height={220}>
      <ComposedChart data={data} margin={{ top: 8, right: 8, left: -18, bottom: 0 }} barCategoryGap={2}>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="label" tickLine={false} axisLine={false} minTickGap={8} />
        <YAxis tickLine={false} axisLine={false} tickFormatter={hTick} width={44} {...hourAxis(Math.max(0, ...data.map((d) => Math.max(d.worked, d.expected))))} />
        <Tooltip {...tooltipStyle} formatter={(v, n) => [formatDuration(Number(v)), n === 'worked' ? 'Trabalhado' : 'Previsto']} />
        <Legend formatter={(v) => <span className="text-xs text-slate-300">{v === 'worked' ? 'Trabalhado' : 'Previsto'}</span>} iconSize={10} />
        <Bar dataKey="worked" fill={C.brand} radius={[4, 4, 0, 0]} maxBarSize={18} />
        <Line dataKey="expected" stroke={C.ref} strokeWidth={2} strokeDasharray="4 4" dot={false} type="stepAfter" />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

export function PlannedVsActualChart({ data }: { data: { label: string; worked: number; expected: number; balance: number }[] }) {
  return (
    <ResponsiveContainer width="100%" height={220}>
      <ComposedChart data={data} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="label" tickLine={false} axisLine={false} />
        <YAxis tickLine={false} axisLine={false} tickFormatter={hTick} width={44} {...hourAxis(Math.max(0, ...data.map((d) => Math.max(d.worked, d.expected))))} />
        <Tooltip
          {...tooltipStyle}
          formatter={(v, n) => [formatDuration(Number(v)), n === 'worked' ? 'Realizado' : 'Previsto']}
        />
        <Legend formatter={(v) => <span className="text-xs text-slate-300">{v === 'worked' ? 'Realizado' : 'Previsto'}</span>} iconSize={10} />
        <Bar dataKey="worked" fill={C.brand} radius={[4, 4, 0, 0]} maxBarSize={36} />
        <Line dataKey="expected" stroke={C.ref} strokeWidth={2} strokeDasharray="4 4" dot={{ r: 4, fill: '#111827', stroke: C.ref, strokeWidth: 2 }} />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

export function DailyBalanceChart({ data }: { data: { label: string; balance: number }[] }) {
  return (
    <ResponsiveContainer width="100%" height={180}>
      <BarChart data={data} margin={{ top: 8, right: 8, left: -12, bottom: 0 }} barCategoryGap={2}>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="label" tickLine={false} axisLine={false} minTickGap={8} />
        <YAxis tickLine={false} axisLine={false} tickFormatter={(m) => formatDuration(m)} width={56} />
        <ReferenceLine y={0} stroke={C.ref} strokeOpacity={0.5} />
        <Tooltip {...tooltipStyle} formatter={(v) => [formatDuration(Number(v), { sign: true }), 'Saldo do dia']} />
        <Bar dataKey="balance" radius={[4, 4, 4, 4]} maxBarSize={18}>
          {data.map((d, i) => <Cell key={i} fill={d.balance >= 0 ? C.pos : C.neg} />)}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

export function FinanceEvolutionChart({ data }: { data: { label: string; estimated: number; received: number | null }[] }) {
  return (
    <ResponsiveContainer width="100%" height={220}>
      <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barGap={2}>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="label" tickLine={false} axisLine={false} />
        <YAxis tickLine={false} axisLine={false} tickFormatter={(v) => `${Math.round(v / 100) / 10}k`} width={40} />
        <Tooltip {...tooltipStyle} formatter={(v, n) => [v == null ? '—' : formatBRL(Number(v)), n === 'estimated' ? 'Previsto' : 'Recebido']} />
        <Legend formatter={(v) => <span className="text-xs text-slate-300">{v === 'estimated' ? 'Previsto' : 'Recebido'}</span>} iconSize={10} />
        <Bar dataKey="estimated" fill={C.brand} radius={[4, 4, 0, 0]} maxBarSize={28} />
        <Bar dataKey="received" fill={C.second} radius={[4, 4, 0, 0]} maxBarSize={28} />
      </BarChart>
    </ResponsiveContainer>
  );
}
