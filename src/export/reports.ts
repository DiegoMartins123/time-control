/**
 * EXPORTAÇÕES — relatório mensal em PDF (jsPDF + AutoTable) e Excel (SheetJS).
 */
import type { MonthResult } from '../domain/bank';
import { buildClosingRows } from '../domain/bank';
import type { ClosingRow, MonthSummary, Settings } from '../domain/types';
import { formatDateBR, formatDuration, monthLabel } from '../domain/time';
import { formatBRL } from '../domain/finance';
import type { AdvanceEstimate, FinalEstimate } from '../domain/finance';

export interface ReportData {
  month: string;
  rows: ClosingRow[];
  summary: MonthSummary;
  closed: boolean;
  closedAt?: string;
  settings: Settings;
  advance?: AdvanceEstimate;
  final?: FinalEstimate;
}

export function reportFromMonth(result: MonthResult, settings: Settings, fin?: { advance: AdvanceEstimate; final: FinalEstimate }): ReportData {
  return {
    month: result.month,
    rows: result.isClosed && result.closing ? result.closing.rows : buildClosingRows(result),
    summary: result.summary,
    closed: result.isClosed,
    closedAt: result.closing?.closedAt,
    settings,
    advance: fin?.advance,
    final: fin?.final,
  };
}

const d = (m: number) => formatDuration(m);
const ds = (m: number) => formatDuration(m, { sign: true });

export function summaryPairs(s: MonthSummary): [string, string][] {
  return [
    ['Total de dias previstos', String(s.expectedDays)],
    ['Total de dias trabalhados', String(s.workedDays)],
    ['Total de horas previstas', d(s.expectedMinutes)],
    ['Total de horas realizadas', d(s.workedMinutes)],
    ['Total de horas extras', d(s.overtimeMinutes)],
    ['Total de horas negativas', d(s.negativeMinutes)],
    ['Saldo anterior', ds(s.previousBalance)],
    ['Créditos', d(s.credits)],
    ['Débitos', d(s.debits)],
    ['Compensações', d(s.compensations)],
    ['Horas pagas', d(s.paidMinutes)],
    ['Saldo final', ds(s.finalBalance)],
  ];
}

function tableRows(rows: ClosingRow[]): string[][] {
  return rows.map((r) => [
    formatDateBR(r.date), r.weekday, r.entry, r.lunchOut, r.lunchIn, r.exit,
    r.worked ? d(r.worked) : '', r.expected ? d(r.expected) : '', r.balance ? ds(r.balance) : '', r.notes || r.kind,
  ]);
}

const HEAD = ['Data', 'Dia', 'Entrada', 'Saída alm.', 'Retorno', 'Saída', 'Trabalhado', 'Previsto', 'Saldo', 'Observações'];

export async function buildPdf(data: ReportData): Promise<Blob> {
  const { jsPDF } = await import('jspdf');
  const { autoTable } = await import('jspdf-autotable');
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const W = doc.internal.pageSize.getWidth();

  doc.setFillColor(8, 11, 18);
  doc.rect(0, 0, W, 22, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text('TIME CONTROL', 12, 11);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(72, 160, 255);
  doc.text('Personal Work & Financial Management', 12, 17);
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(12);
  doc.text(`Fechamento mensal — ${monthLabel(data.month)}`, W - 12, 11, { align: 'right' });
  doc.setFontSize(8);
  doc.text(
    data.closed ? `FECHADO em ${new Date(data.closedAt!).toLocaleString('pt-BR')}` : 'Prévia (mês em aberto)',
    W - 12, 17, { align: 'right' },
  );
  if (data.settings.userName) {
    doc.setTextColor(40, 40, 40);
    doc.setFontSize(9);
    doc.text(`Colaborador: ${data.settings.userName}`, 12, 28);
  }

  autoTable(doc, {
    startY: 31,
    head: [HEAD],
    body: tableRows(data.rows),
    styles: { fontSize: 7.5, cellPadding: 1.4 },
    headStyles: { fillColor: [20, 125, 255], textColor: 255 },
    alternateRowStyles: { fillColor: [244, 246, 250] },
    columnStyles: { 9: { cellWidth: 70 } },
    didParseCell: (h) => {
      if (h.section === 'body' && h.column.index === 8) {
        const v = String(h.cell.raw ?? '');
        if (v.startsWith('-')) h.cell.styles.textColor = [220, 38, 38];
        else if (v.startsWith('+')) h.cell.styles.textColor = [22, 163, 74];
      }
    },
  });

  const y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 6;
  autoTable(doc, {
    startY: y,
    head: [['Resumo do mês', '']],
    body: summaryPairs(data.summary),
    theme: 'grid',
    styles: { fontSize: 8 },
    headStyles: { fillColor: [17, 24, 39] },
    tableWidth: 110,
    margin: { left: 12 },
  });
  if (data.advance && data.final) {
    autoTable(doc, {
      startY: y,
      head: [['Previsão financeira', '']],
      body: [
        ['Adiantamento previsto', formatBRL(data.advance.total)],
        ['Saldo salarial', formatBRL(data.final.salaryBalance)],
        ['Horas extras (pagamento final)', formatBRL(data.final.overtimeValue)],
        ['Descontos', formatBRL(data.final.totalDiscounts)],
        ['Pagamento final estimado', formatBRL(data.final.net)],
        ['Total da competência', formatBRL(data.final.monthTotal)],
      ],
      theme: 'grid',
      styles: { fontSize: 8 },
      headStyles: { fillColor: [17, 24, 39] },
      tableWidth: 110,
      margin: { left: W - 122 },
    });
  }

  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setFontSize(7);
    doc.setTextColor(120);
    doc.text(`Gerado em ${new Date().toLocaleString('pt-BR')} · Página ${i}/${pages}`, W - 12, doc.internal.pageSize.getHeight() - 5, { align: 'right' });
  }
  return doc.output('blob');
}

export async function buildXlsx(data: ReportData): Promise<Blob> {
  const XLSX = await import('xlsx');
  const wb = XLSX.utils.book_new();
  const rows = data.rows.map((r) => ({
    Data: formatDateBR(r.date),
    'Dia da semana': r.weekday,
    Entrada: r.entry,
    'Saída almoço': r.lunchOut,
    Retorno: r.lunchIn,
    'Saída final': r.exit,
    'Total trabalhado': r.worked ? d(r.worked) : '',
    'Trabalhado (min)': r.worked,
    'Jornada prevista': r.expected ? d(r.expected) : '',
    'Previsto (min)': r.expected,
    'Saldo diário': r.balance ? ds(r.balance) : '',
    'Saldo (min)': r.balance,
    Tipo: r.kind,
    Observações: r.notes,
  }));
  const ws = XLSX.utils.json_to_sheet(rows);
  ws['!cols'] = [10, 8, 8, 12, 8, 10, 14, 14, 14, 12, 12, 10, 18, 40].map((w) => ({ wch: w }));
  XLSX.utils.book_append_sheet(wb, ws, 'Registros');

  const sum = [['TIME CONTROL — Fechamento', monthLabel(data.month)], ['Status', data.closed ? 'Fechado' : 'Em aberto'], [], ...summaryPairs(data.summary)];
  if (data.advance && data.final) {
    sum.push([], ['Previsão financeira', ''],
      ['Adiantamento previsto', formatBRL(data.advance.total)],
      ['Saldo salarial', formatBRL(data.final.salaryBalance)],
      ['Horas extras (final)', formatBRL(data.final.overtimeValue)],
      ['Descontos', formatBRL(data.final.totalDiscounts)],
      ['Pagamento final estimado', formatBRL(data.final.net)],
      ['Total da competência', formatBRL(data.final.monthTotal)]);
  }
  const ws2 = XLSX.utils.aoa_to_sheet(sum);
  ws2['!cols'] = [{ wch: 30 }, { wch: 22 }];
  XLSX.utils.book_append_sheet(wb, ws2, 'Resumo');

  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
  return new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

export function reportFilename(month: string, ext: 'pdf' | 'xlsx') {
  return `time-control-${month}.${ext}`;
}
