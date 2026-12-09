import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Plus, Save, Trash2 } from 'lucide-react';
import { Badge, Card, Empty, Field, MonthPicker, PageHeader, Tabs, Toggle, cx, useAction } from '../components/ui';
import { FinanceEvolutionChart } from '../components/charts';
import { useLedger } from '../lib/hooks';
import { financeForMonth, paymentFor, usePayments } from '../lib/financeData';
import { advanceDate, computeAdvance, computeFinal, finalPaymentDate, formatBRL, overtimeForCompetence, overtimeMovementValue } from '../domain/finance';
import { addMonths, formatDateBR, formatDuration, monthLabel, monthOf, MONTH_NAMES, uuid } from '../domain/time';
import type { MonthlyPayment, PayrollItem } from '../domain/types';
import { confirmReceipt, getOrCreatePayment, savePayment } from '../db/repo';

type Tab = 'advance' | 'final' | 'history';

function Row({ label, value, strong, tone, hint }: { label: string; value: string; strong?: boolean; tone?: 'pos' | 'neg' | 'muted'; hint?: string }) {
  return (
    <div className={cx('flex items-center justify-between py-1.5 text-sm', strong && 'border-t border-line pt-2.5 font-semibold')}>
      <span className={cx(!strong && 'text-muted')}>{label}{hint && <span className="block text-[11px] text-muted">{hint}</span>}</span>
      <span className={cx('num', tone === 'pos' && 'text-pos', tone === 'neg' && 'text-neg', tone === 'muted' && 'text-muted line-through')}>{value}</span>
    </div>
  );
}

function ItemsEditor({ title, items, onChange }: { title: string; items: PayrollItem[]; onChange: (i: PayrollItem[]) => void }) {
  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <span className="label mb-0">{title}</span>
        <button className="text-xs text-brand-light" onClick={() => onChange([...items, { id: uuid(), label: '', amount: 0 }])}><Plus size={12} className="inline" /> Adicionar</button>
      </div>
      {items.length === 0 && <p className="text-xs text-muted">Nenhum item.</p>}
      <div className="space-y-2">
        {items.map((it, i) => (
          <div key={it.id} className="flex gap-2">
            <input className="input flex-1" placeholder="Descrição" value={it.label} onChange={(e) => onChange(items.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
            <input className="input num w-32" type="number" step="0.01" min={0} value={it.amount} onChange={(e) => onChange(items.map((x, j) => (j === i ? { ...x, amount: Number(e.target.value) } : x)))} />
            <button className="rounded-lg p-2 text-neg hover:bg-panel-2" onClick={() => onChange(items.filter((_, j) => j !== i))} aria-label="Remover"><Trash2 size={15} /></button>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function FinancePage() {
  const ctx = useLedger();
  const payments = usePayments();
  const [month, setMonth] = useState(() => monthOf(new Date().toISOString().slice(0, 10)));
  const [tab, setTab] = useState<Tab>('advance');
  const [draft, setDraft] = useState<MonthlyPayment | null>(null);
  const [received, setReceived] = useState('');
  const run = useAction();

  const saved = payments?.get(month);
  useEffect(() => {
    if (ctx && payments) setDraft(paymentFor(month, ctx.settings, payments));
    setReceived('');
  }, [month, saved, ctx?.settings, payments]); // eslint-disable-line react-hooks/exhaustive-deps

  const history = useMemo(() => {
    if (!ctx || !payments) return [];
    const months = new Set<string>([...payments.keys()]);
    for (let i = 0; i < 6; i++) months.add(addMonths(monthOf(ctx.today), -i));
    return [...months].sort().reverse().map((m) => ({ month: m, ...financeForMonth(m, ctx.settings, payments, ctx.movements) }));
  }, [ctx, payments]);

  if (!ctx || !payments || !draft) return null;
  const adv = computeAdvance(draft, ctx.movements);
  const fin = computeFinal(draft, ctx.movements);
  const set = (patch: Partial<MonthlyPayment>) => setDraft({ ...draft, ...patch });
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved ?? paymentFor(month, ctx.settings, payments));

  const persist = () => run(async () => {
    const base = await getOrCreatePayment(month);
    await savePayment({ ...draft, id: base.id });
  }, 'Competência salva.');

  const confirm = (kind: 'advance' | 'final') => run(async () => {
    const v = Number(received.replace(',', '.'));
    if (!received || !Number.isFinite(v)) throw new Error('Informe o valor efetivamente recebido.');
    const base = await getOrCreatePayment(month);
    await savePayment({ ...draft, id: base.id });
    await confirmReceipt(month, kind, v);
    setReceived('');
  }, 'Recebimento registrado. Horas extras incluídas marcadas como pagas.');

  const otAll = overtimeForCompetence(month, ctx.movements);

  return (
    <div className="space-y-4">
      <PageHeader title="Financeiro" subtitle="Adiantamento, pagamento final e histórico de competências" />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <MonthPicker month={month} onChange={setMonth} />
        {dirty && tab !== 'history' && <button className="btn-primary" onClick={persist}><Save size={16} /> Salvar alterações</button>}
      </div>
      <Tabs value={tab} onChange={setTab} items={[{ value: 'advance', label: `Adiantamento (dia ${ctx.settings.finance.advanceDay})` }, { value: 'final', label: 'Pagamento final' }, { value: 'history', label: 'Histórico' }]} />

      {tab === 'advance' && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title={`Adiantamento — ${formatDateBR(advanceDate(month, ctx.settings.finance))}`}>
            <Row label="Salário-base" value={formatBRL(adv.grossSalary)} />
            <Row label="Percentual do adiantamento" value={`${adv.percent}%`} />
            <Row label="Valor previsto" value={formatBRL(adv.base)} />
            <Row label="Horas extras incluídas" value={`${formatDuration(adv.overtimeMinutes)} · ${formatBRL(adv.overtimeValue)}`} tone={adv.overtimeValue ? 'pos' : undefined} />
            <Row label="Descontos" value={`- ${formatBRL(adv.discounts)}`} tone={adv.discounts ? 'neg' : undefined} />
            <Row label="Valor total estimado" value={formatBRL(adv.total)} strong />
            {adv.received != null && (
              <>
                <Row label="Valor efetivamente recebido" value={formatBRL(adv.received)} />
                <Row label="Diferença (recebido − previsto)" value={formatBRL(adv.difference!)} tone={adv.difference! >= 0 ? 'pos' : 'neg'} />
              </>
            )}
            <p className="mt-2 text-[11px] text-muted">O percentual é uma estimativa configurável — não presume que o adiantamento seja sempre {adv.percent}% da remuneração efetiva.</p>
          </Card>
          <Card title="Parâmetros da competência">
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <Field label="Salário bruto (R$)"><input className="input num" type="number" step="0.01" value={draft.grossSalary} onChange={(e) => set({ grossSalary: Number(e.target.value) })} /></Field>
                <Field label="Adiantamento (%)"><input className="input num" type="number" min={0} max={100} value={draft.advancePercent} onChange={(e) => set({ advancePercent: Number(e.target.value) })} /></Field>
              </div>
              <Toggle checked={draft.includeOvertimeInAdvance} onChange={(v) => set({ includeOvertimeInAdvance: v })} label="Incluir horas extras no adiantamento" hint="Somente aprovações com destino 'Adiantamento'. Elas não serão somadas no pagamento final." />
              <ItemsEditor title="Descontos do adiantamento" items={draft.advanceDiscounts} onChange={(i) => set({ advanceDiscounts: i })} />
              <div className="border-t border-line pt-3">
                <Field label="Valor efetivamente recebido (R$)">
                  <div className="flex gap-2">
                    <input className="input num" inputMode="decimal" value={received} placeholder={adv.received != null ? String(adv.received) : String(adv.total)} onChange={(e) => setReceived(e.target.value)} />
                    <button className="btn-primary whitespace-nowrap" onClick={() => confirm('advance')}><CheckCircle2 size={16} /> Confirmar</button>
                  </div>
                </Field>
              </div>
            </div>
          </Card>
        </div>
      )}

      {tab === 'final' && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title={`Pagamento final — ${formatDateBR(finalPaymentDate(month, ctx.settings.finance))}`}>
            <Row label="Salário bruto" value={formatBRL(fin.grossSalary)} />
            <Row label="Adiantamento (parcela salarial)" value={`- ${formatBRL(fin.advanceBase)}`} hint={`Adiantamento recebido: ${formatBRL(fin.advanceReceived)}`} />
            <Row label="Saldo salarial" value={formatBRL(fin.salaryBalance)} />
            <Row label="Horas extras remuneráveis" value={`${formatDuration(fin.overtimeMinutes)} · ${formatBRL(fin.overtimeValue)}`} tone={fin.overtimeValue ? 'pos' : undefined} />
            {fin.overtimeInAdvanceValue > 0 && <Row label="Extras já pagas no adiantamento (não somadas)" value={formatBRL(fin.overtimeInAdvanceValue)} tone="muted" />}
            <Row label="Benefícios / adicionais" value={formatBRL(fin.benefits)} />
            <Row label="Ajustes de folha" value={formatBRL(fin.adjustments)} />
            {fin.advanceDifference !== 0 && <Row label="Acerto do adiantamento" value={formatBRL(fin.advanceDifference)} hint="Diferença entre adiantamento previsto e recebido" />}
            <Row label="INSS" value={`- ${formatBRL(fin.inss)}`} tone={fin.inss ? 'neg' : undefined} />
            <Row label="IRRF" value={`- ${formatBRL(fin.irrf)}`} tone={fin.irrf ? 'neg' : undefined} />
            <Row label="Outros descontos" value={`- ${formatBRL(fin.otherDiscounts)}`} tone={fin.otherDiscounts ? 'neg' : undefined} />
            <Row label="Valor líquido estimado" value={formatBRL(fin.net)} strong />
            {fin.received != null && (
              <>
                <Row label="Valor efetivamente recebido" value={formatBRL(fin.received)} />
                <Row label="Diferença (recebido − previsto)" value={formatBRL(fin.difference!)} tone={fin.difference! >= 0 ? 'pos' : 'neg'} />
              </>
            )}
            <Row label="Total da competência (adiant. + final)" value={formatBRL(fin.monthTotal)} />
          </Card>
          <Card title="Lançamentos da folha">
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <Field label="INSS (R$)"><input className="input num" type="number" step="0.01" min={0} value={draft.inss} onChange={(e) => set({ inss: Number(e.target.value) })} /></Field>
                <Field label="IRRF (R$)"><input className="input num" type="number" step="0.01" min={0} value={draft.irrf} onChange={(e) => set({ irrf: Number(e.target.value) })} /></Field>
              </div>
              <ItemsEditor title="Outros descontos" items={draft.otherDiscounts} onChange={(i) => set({ otherDiscounts: i })} />
              <ItemsEditor title="Benefícios" items={draft.benefits} onChange={(i) => set({ benefits: i })} />
              <ItemsEditor title="Ajustes de folha" items={draft.adjustments} onChange={(i) => set({ adjustments: i })} />
              <Field label="Observações"><textarea className="input" rows={2} value={draft.notes} onChange={(e) => set({ notes: e.target.value })} /></Field>
              <div className="border-t border-line pt-3">
                <Field label="Valor efetivamente recebido (R$)">
                  <div className="flex gap-2">
                    <input className="input num" inputMode="decimal" value={received} placeholder={String(fin.received ?? fin.net)} onChange={(e) => setReceived(e.target.value)} />
                    <button className="btn-primary whitespace-nowrap" onClick={() => confirm('final')}><CheckCircle2 size={16} /> Confirmar</button>
                  </div>
                </Field>
              </div>
            </div>
          </Card>
          <Card title="Horas extras da competência" className="lg:col-span-2">
            {otAll.length === 0 ? <Empty>Nenhuma hora extra aprovada para {monthLabel(month)}. Aprove no Banco de horas.</Empty> : (
              <table className="tbl">
                <thead><tr><th>Aprovação</th><th>Horas</th><th>Adicional</th><th>Destino</th><th>Valor</th><th>Status</th></tr></thead>
                <tbody>
                  {otAll.map((m) => (
                    <tr key={m.id}>
                      <td>{formatDateBR(m.date)}</td>
                      <td className="num">{formatDuration(m.minutes)}</td>
                      <td>{m.percent ?? 50}%</td>
                      <td>{(m.target ?? 'final') === 'advance' && draft.includeOvertimeInAdvance ? 'Adiantamento' : 'Pagamento final'}</td>
                      <td className="num">{formatBRL(overtimeMovementValue(m, draft.grossSalary, draft.divisor))}</td>
                      <td><Badge tone={m.status === 'paid' ? 'pos' : 'brand'}>{m.status === 'paid' ? 'Paga' : 'Pendente'}</Badge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        </div>
      )}

      {tab === 'history' && (
        <div className="space-y-4">
          <Card title="Evolução dos recebimentos">
            <FinanceEvolutionChart
              data={[...history].reverse().map((h) => ({
                label: `${MONTH_NAMES[Number(h.month.slice(5)) - 1].slice(0, 3)}/${h.month.slice(2, 4)}`,
                estimated: h.final.monthTotal,
                received: h.payment.advanceReceived != null || h.payment.finalReceived != null ? (h.payment.advanceReceived ?? 0) + (h.payment.finalReceived ?? 0) : null,
              }))}
            />
          </Card>
          <Card title="Competências">
            <div className="-mx-4 overflow-x-auto">
              <table className="tbl">
                <thead>
                  <tr><th>Competência</th><th>Adiant. previsto</th><th>Adiant. recebido</th><th>Final previsto</th><th>Final recebido</th><th>Extras pagas</th><th>Extras pendentes</th><th>Descontos</th><th>Diferença</th></tr>
                </thead>
                <tbody>
                  {history.map((h) => {
                    const ot = overtimeForCompetence(h.month, ctx.movements);
                    const paid = ot.filter((m) => m.status === 'paid');
                    const pending = ot.filter((m) => m.status === 'approved');
                    const val = (l: typeof ot) => l.reduce((s, m) => s + overtimeMovementValue(m, h.payment.grossSalary, h.payment.divisor), 0);
                    const diff = (h.advance.difference ?? 0) + (h.final.difference ?? 0);
                    const hasDiff = h.advance.difference != null || h.final.difference != null;
                    return (
                      <tr key={h.month} className="cursor-pointer hover:bg-panel-2" onClick={() => { setMonth(h.month); setTab('final'); }}>
                        <td>{monthLabel(h.month)}{!h.saved && <span className="ml-1 text-[10px] text-muted">(estimativa)</span>}</td>
                        <td className="num">{formatBRL(h.advance.total)}</td>
                        <td className="num">{h.payment.advanceReceived != null ? formatBRL(h.payment.advanceReceived) : '—'}</td>
                        <td className="num">{formatBRL(h.final.net)}</td>
                        <td className="num">{h.payment.finalReceived != null ? formatBRL(h.payment.finalReceived) : '—'}</td>
                        <td className="num">{formatDuration(paid.reduce((s, m) => s + m.minutes, 0))} · {formatBRL(val(paid))}</td>
                        <td className="num">{formatDuration(pending.reduce((s, m) => s + m.minutes, 0))} · {formatBRL(val(pending))}</td>
                        <td className="num text-neg">{formatBRL(h.final.totalDiscounts + h.advance.discounts)}</td>
                        <td className={cx('num', hasDiff && (diff >= 0 ? 'text-pos' : 'text-neg'))}>{hasDiff ? formatBRL(diff) : '—'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
