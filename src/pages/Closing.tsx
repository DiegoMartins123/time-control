import { useState } from 'react';
import { FileDown, FileSpreadsheet, Lock, Share2, Unlock } from 'lucide-react';
import { Badge, Card, Field, Modal, MonthPicker, PageHeader, cx, useAction } from '../components/ui';
import { useLedger, useMonth } from '../lib/hooks';
import { financeForMonth, usePayments } from '../lib/financeData';
import { buildClosingRows, canCloseMonth, canReopenMonth } from '../domain/bank';
import { formatDateBR, formatDuration, monthLabel, monthOf } from '../domain/time';
import { closeMonth, reopenMonth } from '../db/repo';
import { buildPdf, buildXlsx, reportFilename, reportFromMonth, summaryPairs } from '../export/reports';
import { downloadBlob, shareOrDownload } from '../lib/share';

export default function ClosingPage() {
  const ctx = useLedger();
  const payments = usePayments();
  const [month, setMonth] = useState(() => monthOf(new Date().toISOString().slice(0, 10)));
  const res = useMonth(ctx, month);
  const run = useAction();
  const [reopen, setReopen] = useState(false);
  const [auth, setAuth] = useState({ reason: '', pin: '' });

  if (!ctx || !res || !payments) return null;
  const rows = res.isClosed && res.closing ? res.closing.rows : buildClosingRows(res);
  const closeCheck = canCloseMonth(month, ctx);
  const reopenCheck = canReopenMonth(month, ctx);
  const hasPin = Boolean(ctx.settings.security.pinHash);

  const report = () => {
    const f = financeForMonth(month, ctx.settings, payments, ctx.movements);
    return reportFromMonth(res, ctx.settings, { advance: f.advance, final: f.final });
  };

  const doClose = () => {
    if (!confirm(`Fechar ${monthLabel(month)}? O saldo final será transportado para o mês seguinte e os registros ficarão bloqueados.`)) return;
    void run(() => closeMonth(month, ctx.today), `${monthLabel(month)} fechado.`);
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Fechamento mensal"
        subtitle="Relatório completo, fechamento e exportação"
        actions={<>
          <button className="btn-ghost" onClick={() => run(async () => downloadBlob(await buildPdf(report()), reportFilename(month, 'pdf')), 'PDF gerado.')}><FileDown size={16} /> PDF</button>
          <button className="btn-ghost" onClick={() => run(async () => downloadBlob(await buildXlsx(report()), reportFilename(month, 'xlsx')), 'Excel gerado.')}><FileSpreadsheet size={16} /> Excel</button>
          <button className="btn-ghost" onClick={() => run(async () => { await shareOrDownload(await buildPdf(report()), reportFilename(month, 'pdf'), `TIME CONTROL — ${monthLabel(month)}`); })}><Share2 size={16} /> Compartilhar</button>
        </>}
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <MonthPicker month={month} onChange={setMonth} />
        <div className="flex items-center gap-2">
          {res.isClosed ? <Badge tone="pos"><Lock size={11} className="mr-1" /> Fechado em {new Date(res.closing!.closedAt).toLocaleDateString('pt-BR')}</Badge> : <Badge tone="warn">Em aberto</Badge>}
          {res.isClosed ? (
            <button className="btn-ghost" disabled={!reopenCheck.ok} title={reopenCheck.reason} onClick={() => { setAuth({ reason: '', pin: '' }); setReopen(true); }}><Unlock size={16} /> Reabrir</button>
          ) : (
            <button className="btn-primary" disabled={!closeCheck.ok} title={closeCheck.reason} onClick={doClose}><Lock size={16} /> Fechar mês</button>
          )}
        </div>
      </div>
      {!res.isClosed && !closeCheck.ok && <p className="text-xs text-muted">{closeCheck.reason}</p>}
      {res.summary.incompleteDays > 0 && !res.isClosed && <p className="text-xs text-warn">Atenção: {res.summary.incompleteDays} registro(s) incompleto(s) não entram no saldo.</p>}

      <Card title="Resumo do mês">
        <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3 lg:grid-cols-6">
          {summaryPairs(res.summary).map(([k, v]) => (
            <div key={k} className="rounded-xl border border-line p-3">
              <div className="text-xs text-muted">{k}</div>
              <div className={cx('num mt-1 font-semibold', v.startsWith('+') && 'text-pos', v.startsWith('-') && 'text-neg')}>{v}</div>
            </div>
          ))}
        </div>
      </Card>

      <Card title={`Registros — ${monthLabel(month)}`}>
        <div className="-mx-4 overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr><th>Data</th><th>Dia</th><th>Entrada</th><th>Saída alm.</th><th>Retorno</th><th>Saída</th><th>Trabalhado</th><th>Previsto</th><th>Saldo</th><th>Observações</th></tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.date} className={cx(!r.expected && !r.worked && 'text-muted')}>
                  <td>{formatDateBR(r.date).slice(0, 5)}</td>
                  <td>{r.weekday}</td>
                  <td className="num">{r.entry}</td>
                  <td className="num">{r.lunchOut}</td>
                  <td className="num">{r.lunchIn}</td>
                  <td className="num">{r.exit}</td>
                  <td className="num">{r.worked ? formatDuration(r.worked) : ''}</td>
                  <td className="num">{r.expected ? formatDuration(r.expected) : ''}</td>
                  <td className={cx('num', r.balance > 0 && 'text-pos', r.balance < 0 && 'text-neg')}>{r.balance ? formatDuration(r.balance, { sign: true }) : ''}</td>
                  <td className="max-w-72 truncate text-muted" title={r.notes}>{r.notes || r.kind}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {res.closing && res.closing.history.length > 0 && (
        <Card title="Histórico do fechamento">
          <ul className="space-y-1 text-sm">
            {res.closing.history.map((h, i) => (
              <li key={i}>{new Date(h.at).toLocaleString('pt-BR')} — {h.action === 'closed' ? 'Fechado' : 'Reaberto'}{h.reason && `: ${h.reason}`}</li>
            ))}
          </ul>
        </Card>
      )}

      <Modal open={reopen} onClose={() => setReopen(false)} title={`Reabrir ${monthLabel(month)}`}>
        <div className="space-y-3">
          <p className="text-sm text-muted">A reabertura libera alterações nos registros deste mês. O fechamento anterior fica no histórico. Dica: feche-o novamente após as correções em {formatDateBR(ctx.today)}.</p>
          <Field label="Motivo *"><input className="input" value={auth.reason} onChange={(e) => setAuth({ ...auth, reason: e.target.value })} /></Field>
          <Field label={hasPin ? 'PIN de segurança' : 'Digite REABRIR para confirmar'}>
            <input className="input" type={hasPin ? 'password' : 'text'} inputMode={hasPin ? 'numeric' : 'text'} value={auth.pin} onChange={(e) => setAuth({ ...auth, pin: e.target.value })} />
          </Field>
          <button className="btn-primary w-full" onClick={() => run(async () => { await reopenMonth(month, ctx.today, auth.reason, auth.pin); setReopen(false); }, 'Mês reaberto.')}>Confirmar reabertura</button>
        </div>
      </Modal>
    </div>
  );
}
