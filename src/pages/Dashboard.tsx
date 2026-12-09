import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CalendarClock, Clock, Coins, Hourglass, TrendingDown, TrendingUp, Wallet } from 'lucide-react';
import { Badge, Balance, Card, PageHeader, Stat, toneOf, useAction } from '../components/ui';
import { BankEvolutionChart, DailyHoursChart, FinanceEvolutionChart, PlannedVsActualChart } from '../components/charts';
import { useLedger, useMonth } from '../lib/hooks';
import { financeForMonth, nextPayment, usePayments } from '../lib/financeData';
import { computeMonth } from '../domain/bank';
import { formatBRL, overtimeRate, overtimeValue } from '../domain/finance';
import { MARK_LABELS, nextMark, computeWorked } from '../domain/journey';
import { addMonths, formatDateBR, formatDuration, monthOf, MONTH_NAMES, nowHHmm, WEEKDAY_LONG, weekdayOf } from '../domain/time';
import { registerMark } from '../db/repo';
import { rescheduleAlarms } from '../notifications/service';

export default function Dashboard() {
  const ctx = useLedger();
  const payments = usePayments();
  const month = ctx ? monthOf(ctx.today) : '';
  const res = useMonth(ctx, month);
  const run = useAction();

  const financeSeries = useMemo(() => {
    if (!ctx || !payments) return [];
    return Array.from({ length: 6 }, (_, i) => addMonths(month, i - 5)).map((m) => {
      const f = financeForMonth(m, ctx.settings, payments, ctx.movements);
      const received = f.payment.advanceReceived != null || f.payment.finalReceived != null
        ? (f.payment.advanceReceived ?? 0) + (f.payment.finalReceived ?? 0) : null;
      return { label: MONTH_NAMES[Number(m.slice(5)) - 1].slice(0, 3), estimated: f.final.monthTotal, received };
    });
  }, [ctx, payments, month]);

  if (!ctx || !res || !payments) return null;
  const s = res.summary;
  const fin = ctx.settings.finance;
  const today = ctx.today;
  const todayEntry = ctx.entries.get(today);
  const next = nextMark(todayEntry ?? { entry: null, lunchOut: null, lunchIn: null, exit: null });
  const todayWorked = todayEntry ? computeWorked(todayEntry).worked : 0;
  const balance = s.finalBalance;
  const rate = overtimeRate(fin.grossSalary, fin.divisor, fin.overtimePercent);
  const otValue = overtimeValue(Math.max(0, balance), rate);
  const np = nextPayment(today, ctx.settings, payments, ctx.movements);
  const monthFin = financeForMonth(month, ctx.settings, payments, ctx.movements);
  const avg = s.workedDays ? Math.round(s.workedMinutes / s.workedDays) : 0;

  const evolution = res.evolution.map((e) => ({ label: e.date.slice(8), balance: e.balance }));
  const daily = res.days
    .filter((d) => d.flag !== 'future' && d.flag !== 'before_start' && (d.info.expected > 0 || d.worked > 0))
    .map((d) => ({ label: d.date.slice(8), worked: d.worked, expected: d.info.expected }));
  const weekly = res.weeks.map((w, i) => ({ label: `Sem ${i + 1}`, worked: w.worked, expected: w.expected, balance: w.balance }));

  // Saldo acumulado em meses anteriores (para gráfico multi-mês no banco) — aqui mês corrente
  const prevMonth = computeMonth(addMonths(month, -1), ctx).summary.finalBalance;

  const punch = () =>
    next &&
    run(async () => {
      await registerMark(today, next, nowHHmm());
      await rescheduleAlarms();
    }, `${MARK_LABELS[next]} registrada às ${nowHHmm()}`);

  return (
    <div className="space-y-4">
      <PageHeader title="Painel" subtitle={`${WEEKDAY_LONG[weekdayOf(today)]}, ${formatDateBR(today)}`} />

      <Card className="border-brand/30">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="text-xs uppercase tracking-wide text-muted">Hoje</div>
            <div className="mt-1 flex flex-wrap gap-2 text-sm">
              {(['entry', 'lunchOut', 'lunchIn', 'exit'] as const).map((f) => (
                <span key={f} className="rounded-lg border border-line px-2 py-1">
                  <span className="text-muted">{MARK_LABELS[f]}: </span>
                  <span className="num font-medium">{todayEntry?.[f] ?? '--:--'}</span>
                </span>
              ))}
            </div>
            <div className="mt-2 text-sm text-muted">Trabalhado hoje: <span className="num text-slate-100">{formatDuration(todayWorked)}</span></div>
          </div>
          {next ? (
            <button className="btn-primary px-6 py-4 text-base" onClick={punch}>
              <Clock size={20} /> Registrar {MARK_LABELS[next]}
            </button>
          ) : (
            <Badge tone="pos">Jornada de hoje concluída</Badge>
          )}
        </div>
      </Card>

      {(s.incompleteDays > 0 || s.missingDays > 0) && (
        <Link to="/ponto" className="flex items-center gap-2 rounded-xl border border-warn/40 bg-warn/10 px-4 py-3 text-sm text-warn">
          <AlertTriangle size={16} />
          {s.incompleteDays > 0 && `${s.incompleteDays} registro(s) incompleto(s). `}
          {s.missingDays > 0 && `${s.missingDays} dia(s) útil(eis) sem registro.`} Toque para revisar.
        </Link>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Banco de horas" value={formatDuration(balance, { sign: true })} tone={toneOf(balance)} icon={<Hourglass size={16} />} hint={`Mês anterior: ${formatDuration(prevMonth, { sign: true })}`} />
        <Stat label="Trabalhadas no mês" value={formatDuration(s.workedMinutes)} icon={<Clock size={16} />} hint={`${s.workedDays} dia(s) trabalhado(s)`} />
        <Stat label="Previstas" value={formatDuration(s.expectedMinutes)} hint={`Mês inteiro: ${formatDuration(res.expectedFullMonth)} (${res.expectedDaysFullMonth} dias)`} />
        <Stat label="Média diária" value={formatDuration(avg)} hint={`Jornada: ${formatDuration(ctx.settings.schedule.dailyMinutes)}`} />
        <Stat label="Horas extras (mês)" value={formatDuration(s.overtimeMinutes)} tone="pos" icon={<TrendingUp size={16} />} />
        <Stat label="Horas negativas (mês)" value={formatDuration(s.negativeMinutes)} tone={s.negativeMinutes ? 'neg' : 'neutral'} icon={<TrendingDown size={16} />} />
        <Stat label="Valor est. horas extras" value={formatBRL(otValue)} tone="brand" icon={<Coins size={16} />} hint={`Saldo positivo × ${formatBRL(rate)}/h`} />
        <Stat
          label="Próximo pagamento"
          value={formatBRL(np.amount)}
          icon={<CalendarClock size={16} />}
          hint={`${np.kind === 'advance' ? 'Adiantamento' : 'Pagamento final'} · ${formatDateBR(np.date)}`}
        />
      </div>

      <Card title="Previsão financeira do mês" action={<Link to="/financeiro" className="text-xs text-brand-light">Detalhes</Link>}>
        <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <div><div className="text-muted">Adiantamento (dia {fin.advanceDay})</div><div className="num text-lg font-semibold">{formatBRL(monthFin.advance.total)}</div></div>
          <div><div className="text-muted">Pagamento final</div><div className="num text-lg font-semibold">{formatBRL(monthFin.final.net)}</div></div>
          <div><div className="text-muted">Horas extras aprovadas</div><div className="num text-lg font-semibold">{formatBRL(monthFin.final.overtimeValue + monthFin.advance.overtimeValue)}</div></div>
          <div><div className="text-muted">Total estimado</div><div className="num text-lg font-semibold text-brand-light"><Wallet size={14} className="mr-1 inline" />{formatBRL(monthFin.final.monthTotal)}</div></div>
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Evolução do banco de horas" action={<Balance minutes={balance} className="text-sm" />}>
          {evolution.length ? <BankEvolutionChart data={evolution} /> : <p className="text-sm text-muted">Sem dados no mês.</p>}
        </Card>
        <Card title="Horas trabalhadas por dia">
          <DailyHoursChart data={daily} />
        </Card>
        <Card title="Previsto × realizado (semanas)">
          <PlannedVsActualChart data={weekly} />
        </Card>
        <Card title="Evolução financeira mensal">
          <FinanceEvolutionChart data={financeSeries} />
        </Card>
      </div>
    </div>
  );
}
