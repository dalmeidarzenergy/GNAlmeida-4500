import { useEffect, useState, type ReactNode } from "react";
import { CalendarDays, CheckCircle2, CircleAlert, Download, Plus, RotateCcw, X } from "lucide-react";
import { Empty, Modal, PageHeader } from "../components/ui/kit";
import { calculateNeeds, filterNeedsActivity, initialMonth, isDate, isMonth, todayInLisbon, type CalendarSettings } from "../lib/necessidades";
import { dayMonth, decimal, fullDate, monthStats, percent, sellerHeaders, show, weekHeaders } from "../lib/necessidades-display";
import { downloadNeedsPdf } from "../lib/necessidades-pdf";
import { loadNeeds } from "../lib/necessidades-storage";
import { useNeedsMonth } from "../queries/necessidades";
import { useMe } from "../queries/me";
import "./necessidades.css";

const dateMin = "1900-01-01";
const dateMax = "9999-12-31";
function Sheet({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return <section className="card needs-sheet" aria-labelledby={id}>
    <h2 id={id}>{title}</h2>
    <div className="needs-scroll" role="region" aria-labelledby={id} tabIndex={0}>
      <table className="needs-table" aria-labelledby={id}>{children}</table>
    </div>
  </section>;
}

function Performance({ row }: { row: ReturnType<typeof calculateNeeds>["team"] }) {
  return <><td>{show(row.gap)}</td><td>{show(row.days)}</td><td className="needs-daily-cell">{show(row.daily, decimal)}</td><td>{show(row.attained, percent)}</td></>;
}

function Calculator({ viewerId, editable, canViewSource }: { viewerId: string; editable: boolean; canViewSource: boolean }) {
  const storageKey = `rzenergy:necessidades:v1:${viewerId}`;
  const [today, setToday] = useState(todayInLisbon);
  const [loaded] = useState(() => loadNeeds(storageKey, today.slice(0, 7)));
  const [data, setData] = useState(loaded.data);
  const [storageWarning, setStorageWarning] = useState(loaded.failed);
  const [pendingSave, setPendingSave] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState(false);
  const [holiday, setHoliday] = useState("");
  const [reset, setReset] = useState(false);
  const [sellerId, setSellerId] = useState("");
  const { selected, months } = data;
  const inputs = months[selected];
  const crm = useNeedsMonth(selected, viewerId, canViewSource);
  const activity = canViewSource && !crm.isError ? crm.data : undefined;
  const sellers = [...(activity?.sellers ?? [])].sort((a, b) => a.name.localeCompare(b.name, "pt-PT"));
  const seller = sellers.find((person) => person.id === sellerId);
  const result = activity ? calculateNeeds(selected, inputs, filterNeedsActivity(activity, seller), today) : null;

  useEffect(() => {
    const refresh = () => setToday(todayInLisbon());
    const timer = window.setInterval(refresh, 60_000);
    window.addEventListener("focus", refresh);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", refresh); };
  }, []);
  useEffect(() => {
    if (!editable || !pendingSave) return;
    try {
      localStorage.setItem(storageKey, JSON.stringify(data));
      setStorageWarning(false);
    } catch { setStorageWarning(true); }
    setPendingSave(false);
  }, [data, editable, pendingSave, storageKey]);

  function update(change: (month: CalendarSettings) => CalendarSettings) {
    if (!editable) return;
    setData((prev) => ({ ...prev, months: { ...prev.months, [selected]: change(prev.months[selected]) } }));
    setPendingSave(true);
  }
  function changeMonth(value: string) {
    if (!isMonth(value)) return;
    setData((prev) => ({ selected: value, months: prev.months[value] ? prev.months : { ...prev.months, [value]: initialMonth() } }));
    setHoliday("");
    setExportError(false);
    if (editable) setPendingSave(true);
  }
  function addHoliday() {
    if (!isDate(holiday) || !holiday.startsWith(`${selected}-`) || inputs.extraHolidays.includes(holiday)) return;
    update((p) => ({ ...p, extraHolidays: [...p.extraHolidays, holiday].sort() }));
    setHoliday("");
  }
  function resetMonth() {
    update(initialMonth);
    setHoliday("");
    setReset(false);
  }

  async function exportPdf() {
    if (!result) return;
    setExporting(true);
    setExportError(false);
    try { await downloadNeedsPdf(selected, inputs, today, result, seller?.name); }
    catch { setExportError(true); }
    finally { setExporting(false); }
  }

  return <div className="needs">
    <PageHeader eyebrow="Gestão de Empresa / Necessidades" title="Calculadora de objetivos de vendas" subtitle="Objetivos e vendas dos funcionários da D2D Consulting para o mês selecionado.">
      <button type="button" className="btn btn-primary" disabled={exporting || !result} onClick={exportPdf}>
        <Download size={16} aria-hidden="true" /> {exporting ? "A preparar PDF…" : "Descarregar PDF"}
      </button>
    </PageHeader>
    {exportError && <p className="mb-4 text-sm text-danger" role="alert">Não foi possível descarregar o PDF. Tenta novamente.</p>}
    {!editable && <p className="mb-4 text-sm text-ink-2">Modo de visualização</p>}
    {storageWarning && <p className="mb-4 text-sm text-danger" role="alert">Não foi possível usar os dados guardados. Confirma se o navegador permite o armazenamento antes de fechar a página.</p>}
    <div className="needs-top">
      <section className="card needs-params" aria-labelledby="needs-parameters">
        <h2 id="needs-parameters"><CalendarDays size={17} aria-hidden="true" /> Parâmetros</h2>
        <div className="needs-param-grid">
          <label>Mês<input className="input needs-entry" aria-label="Mês" type="month" min="1900-01" max="9999-12" value={selected} onChange={(e) => changeMonth(e.target.value)} /></label>
          <label>Comercial<select className="input" value={seller?.id ?? ""} disabled={!sellers.length} onChange={(e) => setSellerId(e.target.value)}>
            <option value="">Todos os comerciais</option>
            {sellers.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
          </select></label>
          <label>Data de referência<input className="input needs-entry" aria-label="Data de referência" type="date" min={dateMin} max={dateMax} value={inputs.reference} readOnly={!editable} onChange={(e) => {
            const value = e.target.value;
            if (!value || isDate(value)) update((p) => ({ ...p, reference: value }));
          }} /><small>Em branco = hoje ({fullDate(today)}). A data conta se for dia útil.</small></label>
          <label className="needs-check"><input type="checkbox" checked={inputs.nationalHolidays} disabled={!editable} onChange={(e) => { const nationalHolidays = e.target.checked; update((p) => ({ ...p, nationalHolidays })); }} /> Descontar feriados nacionais</label>
        </div>
        <div className="needs-holidays">
          <label htmlFor={editable ? "needs-holiday" : undefined}>Outros feriados <small>(ex.: municipal)</small></label>
          {editable && <form onSubmit={(e) => { e.preventDefault(); addHoliday(); }}>
            <input id="needs-holiday" aria-label="Data do feriado adicional" className="input needs-entry" type="date" min={`${selected}-01`} max={`${selected}-${new Date(Date.UTC(Number(selected.slice(0, 4)), Number(selected.slice(5)), 0)).getUTCDate()}`} value={holiday} onChange={(e) => setHoliday(e.target.value)} />
            <button type="submit" className="btn btn-ghost" disabled={!isDate(holiday) || !holiday.startsWith(`${selected}-`) || inputs.extraHolidays.includes(holiday)}><Plus size={15} aria-hidden="true" /> Adicionar</button>
          </form>}
          {inputs.extraHolidays.length > 0 && <ul className="needs-tags">{inputs.extraHolidays.map((date) => <li key={date}>
            {dayMonth(date)} {editable && <button type="button" className="btn-icon" aria-label={`Remover feriado ${fullDate(date)}`} onClick={() => update((p) => ({ ...p, extraHolidays: p.extraHolidays.filter((d) => d !== date) }))}><X size={13} aria-hidden="true" /></button>}
          </li>)}</ul>}
        </div>
      </section>
      {!canViewSource ? <div className="card"><Empty title="Dados do CRM indisponíveis" text="Precisas de acesso a Metas e Vendas para consultar os resultados." /></div>
        : crm.isError ? <div className="card"><Empty title="Não foi possível carregar os dados do CRM" text="Confirma o acesso a Metas e Vendas ou tenta novamente." /><div className="px-4 pb-4 text-center"><button type="button" className="btn btn-ghost" onClick={() => void crm.refetch()}>Tentar novamente</button></div></div>
        : !result ? <div className="card p-5 text-ink-2" role="status">A carregar dados do CRM…</div>
        : <MonthlySummary result={result} />}
    </div>
    {result && <Results result={result} filtered={Boolean(seller)} />}
    {editable && <footer className="needs-footer">
      <button type="button" className="btn btn-ghost" onClick={() => setReset(true)}><RotateCcw size={15} aria-hidden="true" /> Repor calendário</button>
    </footer>}
    {reset && <Modal open title="Repor calendário?" onClose={() => setReset(false)}>
      <p className="text-ink-2">Repõe os parâmetros do calendário deste mês. Não altera dados do CRM.</p>
      <div className="mt-5 flex flex-wrap justify-end gap-2"><button type="button" className="btn btn-ghost" onClick={() => setReset(false)}>Cancelar</button><button type="button" className="btn btn-primary" onClick={resetMonth}>Repor calendário</button></div>
    </Modal>}
  </div>;
}

type Result = ReturnType<typeof calculateNeeds>;

function MonthlySummary({ result }: { result: Result }) {
  const { month } = result;
  const progress = Math.min(100, Math.max(0, (month.attained ?? 0) * 100));
  return <section className="card needs-month" aria-labelledby="needs-month-title">
    <h2 id="needs-month-title">Mês</h2>
    <div className="needs-hero"><div><span>Necessidade diária</span><strong data-testid="month-daily">{show(month.daily)}</strong></div><span>vendas / dia</span></div>
    <progress aria-label="Progresso do objetivo mensal" value={progress} max={100} />
    <dl className="needs-stats">{monthStats(result).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
  </section>;
}

function Results({ result, filtered }: { result: Result; filtered: boolean }) {
  const { weeks, totals, sellers, team, difference } = result;
  return <>
    <p className="mb-3 text-xs text-ink-2">Só contam vendas do mês selecionado. Anuladas e baixas contam na semana da mudança de estado, se ocorreu nesse mesmo mês. «Pedido de Baixa» seguido de «Baixa» conta uma vez.</p>
    <Sheet id="needs-weekly" title="Semanalmente">
      <thead><tr>{weekHeaders.map((s) => <th scope="col" key={s}>{s}</th>)}</tr></thead>
      <tbody>{weeks.map((w, index) => <tr key={w.start}>
        <th scope="row">{index + 1}</th><td>{dayMonth(w.start)}</td><td>{dayMonth(w.end)}</td><td>{show(w.workdays)}</td>
        <td>{show(w.entered)}</td><td>{show(w.cancelled)}</td><td>{show(w.lost)}</td>
        <td>{show(w.net)}</td><td>{show(w.accumulated)}</td><td data-testid="week-target">{show(w.goal)}</td><td>{show(w.gap)}</td><td>{show(w.remaining)}</td><td className="needs-daily-cell">{show(w.daily)}</td><td>{show(w.attained, percent)}</td>
      </tr>)}</tbody>
      <tfoot><tr><th scope="row" colSpan={4}>Total</th><td>{show(totals.entered)}</td><td>{show(totals.cancelled)}</td><td>{show(totals.lost)}</td><td>{show(totals.net)}</td><td colSpan={6} /></tr></tfoot>
    </Sheet>
    {!filtered && <Sheet id="needs-team" title="Por equipa">
      <thead><tr><th scope="col">Equipa</th>{sellerHeaders.map((s) => <th scope="col" key={s}>{s}</th>)}</tr></thead>
      <tbody><tr><th scope="row">D2D Consulting</th><td>{show(team.target)}</td><td>{show(team.net)}</td><Performance row={team} /></tr></tbody>
    </Sheet>}
    <Sheet id="needs-sellers" title="Por comercial">
      <thead><tr><th scope="col">Comercial</th>{sellerHeaders.map((s) => <th scope="col" key={s}>{s}</th>)}</tr></thead>
      <tbody>{sellers.map((s) => <tr key={s.id}>
        <th scope="row">{s.name}</th><td>{show(s.target)}</td><td>{show(s.net)}</td><Performance row={s} />
      </tr>)}
      {sellers.length === 0 && <tr><td colSpan={7}>Sem comerciais.</td></tr>}</tbody>
      <tfoot><tr><th scope="row">Total</th><td>{show(team.target)}</td><td>{show(team.net)}</td><Performance row={team} /></tr></tfoot>
    </Sheet>
    <section className="card needs-verification" aria-labelledby="needs-checks">
      <div><h2 id="needs-checks">Verificações</h2><p>Ao dia dos comerciais ({show(team.net)}) menos o das semanas ({show(totals.net)}).</p></div>
      <span role="status" className={difference === 0 ? "needs-ok" : "needs-difference"}>{difference === 0 ? <CheckCircle2 size={17} aria-hidden="true" /> : <CircleAlert size={17} aria-hidden="true" />}{difference === 0 ? "OK" : `Diferença: ${show(difference)}`}</span>
    </section>
  </>;
}

export default function NecessidadesPage() {
  const me = useMe();
  if (me.isLoading) return <div className="skeleton h-64 rounded-[14px]" />;
  const permission = me.data?.permissions?.necessidades;
  if (!me.data || !permission?.view) return <PageHeader title="Necessidades" subtitle="Não foi possível confirmar o acesso a esta página." />;
  return <Calculator key={me.data.id} viewerId={me.data.id} canViewSource={Boolean(me.data.permissions.metas?.view && me.data.permissions.vendas?.view)} editable={permission.edit && !permission.readOnly} />;
}
