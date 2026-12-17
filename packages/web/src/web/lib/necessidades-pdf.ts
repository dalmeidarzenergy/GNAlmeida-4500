import type { CalendarSettings } from "./necessidades";
import { dayMonth, decimal, fullDate, monthStats, percent, sellerHeaders, show, weekHeaders, type NeedsResult } from "./necessidades-display";

const blue = "#1B5F7E";
const ink = "#182A36";
const muted = "#435D6B";
const tint = "#E0EDF4";
const plain = (text: string) => text.replace(/\s+/g, " ").trim();
type ReportRow = { values: string[]; total?: boolean };

export async function downloadNeedsPdf(selected: string, inputs: CalendarSettings, today: string, result: NeedsResult, commercial?: string) {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ orientation: "landscape", format: "a4", unit: "mm", lineHeight: 1.16, compress: true });
  const margin = 12;
  const right = doc.internal.pageSize.getWidth() - margin;
  const width = right - margin;
  const bottom = doc.internal.pageSize.getHeight() - 15;
  const period = `${selected.slice(5)}/${selected.slice(0, 4)}`;
  const { month, totals, weeks, team, sellers, difference } = result;
  let y = margin;
  doc.setProperties({ title: `Necessidades — ${period}`, subject: "Objetivos de vendas" });

  function style(size: number, color = ink, bold = false) {
    doc.setFont("helvetica", bold ? "bold" : "normal").setFontSize(size).setTextColor(color);
  }
  function pageHeader(continued = false) {
    style(8, blue, true);
    doc.text("RZ ENERGY  /  GESTÃO DE EMPRESA", margin, y + 3);
    style(continued ? 15 : 22, ink, true);
    doc.text("Necessidades", margin, y + (continued ? 10 : 13));
    style(12, blue, true);
    doc.text(period, right, y + (continued ? 10 : 13), { align: "right" });
    y += continued ? 16 : 19;
  }
  function nextPage() {
    doc.addPage();
    y = margin;
    pageHeader(true);
  }
  function table(title: string, headers: string[], weights: number[], rows: ReportRow[]) {
    const sum = weights.reduce((a, b) => a + b, 0);
    const columns = weights.map((weight) => width * weight / sum);
    const measure = (values: string[], size: number, bold: boolean): string[][] => {
      style(size, ink, bold);
      return values.map((value, i) => doc.splitTextToSize(plain(value), columns[i] - 4));
    };
    const headerCells = measure(headers, 8, true);
    const rowHeight = (cells: string[][]) => 3.6 + 3.4 * Math.max(1, ...cells.map((lines) => lines.length));
    function draw(cells: string[][], height: number) {
      let x = margin;
      cells.forEach((lines, i) => {
        if (lines.length) doc.text(lines, i === 0 ? x + 2 : x + columns[i] - 2, y + 4.6, { align: i === 0 ? "left" : "right" });
        x += columns[i];
      });
      y += height;
    }
    function heading(continued = false) {
      style(10, ink, true);
      doc.text(continued ? `${title} (continuação)` : title, margin, y + 4);
      y += 6;
      const height = rowHeight(headerCells);
      doc.setFillColor(blue).rect(margin, y, width, height, "F");
      style(8, "#FFFFFF", true);
      draw(headerCells, height);
    }
    const first = rows[0];
    if (y + 6 + rowHeight(headerCells) + rowHeight(measure(first.values, 8, !!first.total)) > bottom) nextPage();
    heading();
    rows.forEach(({ values, total }, i) => {
      const cells = measure(values, 8, !!total);
      const height = rowHeight(cells);
      if (y + height > bottom) {
        nextPage();
        heading(true);
      }
      if (total || i % 2 === 1) doc.setFillColor(total ? tint : "#F4F8FA").rect(margin, y, width, height, "F");
      style(8, ink, !!total);
      draw(cells, height);
    });
    y += 4;
  }

  pageHeader();
  style(9, muted);
  if (commercial) {
    const lines: string[] = doc.splitTextToSize(`Comercial: ${plain(commercial)}`, width);
    doc.text(lines, margin, y + 2);
    y += lines.length * 4 + 2;
  }
  doc.text(`Data de referência: ${fullDate(inputs.reference || today)}${inputs.reference ? "" : " (automática)"}  |  Descontar feriados nacionais: ${inputs.nationalHolidays ? "Sim" : "Não"}`, margin, y + 2);
  const holidays: string[] = doc.splitTextToSize(`Outros feriados: ${inputs.extraHolidays.map(fullDate).join(", ") || "Nenhum"}`, width);
  doc.text(holidays, margin, y + 7);
  y += 8 + holidays.length * 4;
  doc.text("Fonte: Metas e Vendas do CRM. Só contam vendas do mês selecionado e mudanças para anulação ou baixa nesse mesmo mês.", margin, y + 2);
  y += 6;
  doc.setFillColor(tint).rect(margin, y, width, 10, "F");
  style(12, blue, true);
  doc.text(`Necessidade diária: ${show(month.daily)}${month.daily === null ? "" : " vendas / dia"}`, margin + 3, y + 6.5);
  y += 12;
  const stats = monthStats(result);
  const statWidth = width / stats.length;
  stats.forEach(([label, value], i) => {
    const x = margin + statWidth * i;
    style(8, muted);
    doc.text(label, x + 2, y + 3);
    style(10, ink, true);
    doc.text(plain(value), x + 2, y + 8);
  });
  y += 12;

  table("Semanalmente", weekHeaders, [14, 13, 13, 15, 19, 19, 19, 19, 20, 19, 19, 18, 23, 24], [
    ...weeks.map((w, i) => ({ values: [String(i + 1), dayMonth(w.start), dayMonth(w.end), show(w.workdays), show(w.entered), show(w.cancelled), show(w.lost), show(w.net), show(w.accumulated), show(w.goal), show(w.gap), show(w.remaining), show(w.daily), show(w.attained, percent)] })),
    { values: ["Total", "", "", "", show(totals.entered), show(totals.cancelled), show(totals.lost), show(totals.net)], total: true },
  ]);
  const performance = (row: NeedsResult["team"]) => [show(row.target), show(row.net), show(row.gap), show(row.days), show(row.daily, decimal), show(row.attained, percent)];
  const performanceWidths = [71, 32, 32, 32, 32, 39, 32];
  if (!commercial) table("Por equipa", ["Equipa", ...sellerHeaders], performanceWidths, [{ values: ["D2D Consulting", ...performance(team)] }]);
  table("Por comercial", ["Comercial", ...sellerHeaders], performanceWidths, [
    ...(sellers.length ? sellers.map((s) => ({ values: [plain(s.name) || "–", ...performance(s)] })) : [{ values: ["Sem comerciais."] }]),
    { values: ["Total", ...performance(team)], total: true },
  ]);
  if (y + 7 > bottom) nextPage();
  style(9, difference === 0 ? "#176343" : "#A1232C", true);
  doc.text(`Verificações: ${difference === 0 ? "OK" : `Diferença: ${show(difference)}`}`, margin, y + 4);
  style(8, muted);
  doc.text(`Ao dia dos comerciais (${show(team.net)}) menos o das semanas (${show(totals.net)}).`, right, y + 4, { align: "right" });

  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    doc.setDrawColor(tint).line(margin, bottom + 2, right, bottom + 2);
    style(8, muted);
    doc.text(`Necessidades  ·  ${period}`, margin, bottom + 7);
    doc.text(`${page} / ${pages}`, right, bottom + 7, { align: "right" });
  }
  await doc.save(`necessidades-${selected}.pdf`, { returnPromise: true });
}
