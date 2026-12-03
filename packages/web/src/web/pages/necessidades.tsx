import { useEffect, useState, type ReactNode } from "react";
import { CalendarDays, CheckCircle2, CircleAlert, Plus, RotateCcw, Trash2, X } from "lucide-react";
import { Modal, PageHeader } from "../components/ui/kit";
import { calculateNeeds, initialMonth, isDate, isMonth, newSeller, todayInLisbon, zeroWeek, type MonthInputs } from "../lib/necessidades";
import { loadNeeds, maxSales } from "../lib/necessidades-storage";
import { useMe } from "../queries/me";
import "./necessidades.css";

const dateMin = "1900-01-01";
const dateMax = "9999-12-31";
const integer = new Intl.NumberFormat("pt-PT");
const decimal = new Intl.NumberFormat("pt-PT", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const percent = new Intl.NumberFormat("pt-PT", { style: "percent", maximumFractionDigits: 1 });
const show = (value: number | null, fmt = integer) => value === null ? "–" : fmt.format(value === 0 ? 0 : value);
const dayMonth = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}`;
const fullDate = (date: string) => `${dayMonth(date)}/${date.slice(0, 4)}`;
const weekFields = [["entered", "Inseridas"], ["cancelled", "Anulados"], ["lost", "Baixas"]] as const;
const sellerHeaders = ["Objetivo", "Ao dia", "Desvio", "Dias em falta", "Necessidade diária", "% atingido"];

function Quantity({ label, value, editable, optional = false, signed = false, onChange }: {
  label: string; value: number | null; editable: boolean; optional?: boolean; signed?: boolean; onChange: (value: number | null) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  if (!editable) return <span>{show(value)}</span>;
  return <input type="number" className="input needs-entry needs-number" aria-label={label} inputMode={signed ? undefined : "numeric"} min={signed ? -maxSales : 0} max={maxSales} step={1} placeholder={optional ? "Automático" : "0"} value={draft ?? value ?? ""}
    onBlur={() => setDraft(null)}
    onChange={(e) => {
      const { value: raw, valueAsNumber: n } = e.currentTarget;
      if (!raw) {
        setDraft(""); // Mantém vazio ou permite acabar de escrever um número negativo.
        if (!e.currentTarget.validity.badInput) onChange(optional ? null : 0);
      } else if (/^-?\d+$/.test(raw) && Number.isInteger(n) && n >= (signed ? -maxSales : 0) && n <= maxSales) {
        setDraft(raw);
        onChange(n);
      }
    }} />;
}

function Sheet({ id, title, action, children }: { id: string; title: string; action?: ReactNode; children: ReactNode }) {
  return <section className="card needs-sheet" aria-labelledby={id}>
    <h2 id={id}>{title}</h2>
    {action && <div className="needs-sheet-action">{action}</div>}
    <div className="needs-scroll" role="region" aria-labelledby={id} tabIndex={0}>
      <table className="needs-table" aria-labelledby={id}>{children}</table>
    </div>
  </section>;
}

function Performance({ row }: { row: ReturnType<typeof calculateNeeds>["team"] }) {
  return <><td>{show(row.gap)}</td><td>{show(row.days)}</td><td className="needs-daily-cell">{show(row.daily, decimal)}</td><td>{show(row.attained, percent)}</td></>;
}

function Calculator({ storageKey, editable }: { storageKey: string; editable: boolean }) {
  const [today, setToday] = useState(todayInLisbon);
  const [loaded] = useState(() => loadNeeds(storageKey, today.slice(0, 7)));
  const [data, setData] = useState(loaded.data);
  const [storageWarning, setStorageWarning] = useState(loaded.failed);
  const [pendingSave, setPendingSave] = useState(false);
  const [holiday, setHoliday] = useState("");
  const [reset, setReset] = useState<null | "numbers" | "all">(null);
  const { selected, months } = data;
  const inputs = months[selected];
  const result = calculateNeeds(selected, inputs, today);
  const { month, weeks, totals, sellers, team, difference } = result;
  const progress = Math.min(100, Math.max(0, (month.attained ?? 0) * 100));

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

  function update(change: (month: MonthInputs) => MonthInputs) {
    if (!editable) return;
    setData((prev) => ({ ...prev, months: { ...prev.months, [selected]: change(prev.months[selected]) } }));
    setPendingSave(true);
  }
  function changeMonth(value: string) {
    if (!isMonth(value) || !editable) return;
    setData((prev) => ({ selected: value, months: prev.months[value] ? prev.months : { ...prev.months, [value]: initialMonth() } }));
    setHoliday("");
    setPendingSave(true);
  }
  function addHoliday() {
    if (!isDate(holiday) || !holiday.startsWith(`${selected}-`) || inputs.extraHolidays.includes(holiday)) return;
    update((p) => ({ ...p, extraHolidays: [...p.extraHolidays, holiday].sort() }));
    setHoliday("");
  }
  function resetMonth() {
    if (!reset) return;
    update((p) => ({ ...initialMonth(), ...(reset === "numbers" && p.sellers.length > 0 ? { sellers: p.sellers.map((s) => ({ ...s, target: 0, net: 0 })) } : {}) }));
    setHoliday("");
    setReset(null);
  }

  const monthStats = [
    ["Objetivo", show(month.target)], ["Ao dia", show(month.net)], ["Desvio", show(month.gap)], ["% atingido", show(month.attained, percent)],
    ["Dias úteis", show(month.workdays)], ["Dias em falta", show(month.days)], ["Baixas", show(totals.lost)], ["Anulados", show(totals.cancelled)],
  ];

  return <div className="needs">
    <PageHeader eyebrow="Gestão de Empresa / Necessidades" title="Calculadora de objetivos de vendas" subtitle="Preenche as células amarelas. Fica tudo guardado neste dispositivo." />
    {!editable && <p className="mb-4 text-sm text-ink-2">Modo de visualização</p>}
    {storageWarning && <p className="mb-4 text-sm text-danger" role="alert">Não foi possível usar os dados guardados. Confirma se o navegador permite o armazenamento antes de fechar a página.</p>}
    <div className="needs-top">
      <section className="card needs-params" aria-labelledby="needs-parameters">
        <h2 id="needs-parameters"><CalendarDays size={17} aria-hidden="true" /> Parâmetros</h2>
        <div className="needs-param-grid">
          <label>Mês<input className="input needs-entry" aria-label="Mês" type="month" min="1900-01" max="9999-12" value={selected} readOnly={!editable} onChange={(e) => changeMonth(e.target.value)} /></label>
          <label>Data de referência<input className="input needs-entry" aria-label="Data de referência" type="date" min={dateMin} max={dateMax} value={inputs.reference} readOnly={!editable} onChange={(e) => {
            const value = e.target.value;
            if (!value || isDate(value)) update((p) => ({ ...p, reference: value }));
          }} /><small>Em branco = hoje ({fullDate(today)})</small></label>
          <label>Dias em falta (manual)<Quantity label="Dias em falta (manual)" value={inputs.manualDays} optional editable={editable} onChange={(manualDays) => update((p) => ({ ...p, manualDays }))} /></label>
          <label className="needs-check"><input type="checkbox" checked={inputs.nationalHolidays} disabled={!editable} onChange={(e) => { const nationalHolidays = e.target.checked; update((p) => ({ ...p, nationalHolidays })); }} /> Descontar feriados nacionais</label>
        </div>
        <div className="needs-holidays">
          <label htmlFor={editable ? "needs-holiday" : undefined}>Outros feriados <small>(ex.: municipal)</small></label>
          {editable && <form onSubmit={(e) => { e.preventDefault(); addHoliday(); }}>
            <input id="needs-holiday" aria-label="Data do feriado adicional" className="input needs-entry" type="date" min={`${selected}-01`} max={weeks[weeks.length - 1].end} value={holiday} onChange={(e) => setHoliday(e.target.value)} />
            <button type="submit" className="btn btn-ghost" disabled={!isDate(holiday) || !holiday.startsWith(`${selected}-`) || inputs.extraHolidays.includes(holiday)}><Plus size={15} aria-hidden="true" /> Adicionar</button>
          </form>}
          {inputs.extraHolidays.length > 0 && <ul className="needs-tags">{inputs.extraHolidays.map((date) => <li key={date}>
            {dayMonth(date)} {editable && <button type="button" className="btn-icon" aria-label={`Remover feriado ${fullDate(date)}`} onClick={() => update((p) => ({ ...p, extraHolidays: p.extraHolidays.filter((d) => d !== date) }))}><X size={13} aria-hidden="true" /></button>}
          </li>)}</ul>}
        </div>
      </section>
      <section className="card needs-month" aria-labelledby="needs-month-title">
        <h2 id="needs-month-title">Mês</h2>
        <div className="needs-hero"><div><span>Necessidade diária</span><strong data-testid="month-daily">{show(month.daily)}</strong></div><span>vendas / dia</span></div>
        <progress aria-label="Progresso do objetivo mensal" value={progress} max={100} />
        <dl className="needs-stats">{monthStats.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      </section>
    </div>
    <Sheet id="needs-weekly" title="Semanalmente">
      <thead><tr>{["Semana", "Início", "Fim", "Dias úteis", "Inseridas", "Anulados", "Baixas", "Ao dia", "Acumulado", "Objetivo", "Desvio", "Dias em falta", "Necessidade diária", "% atingido"].map((s) => <th scope="col" key={s}>{s}</th>)}</tr></thead>
      <tbody>{weeks.map((w, index) => <tr key={w.start}>
        <th scope="row">{index + 1}</th><td>{dayMonth(w.start)}</td><td>{dayMonth(w.end)}</td><td>{show(w.workdays)}</td>
        {weekFields.map(([field, label]) => <td key={field}><Quantity label={`${label} — semana ${index + 1}`} value={w[field]} editable={editable} onChange={(v) => update((p) => ({ ...p, weekly: { ...p.weekly, [w.start]: { ...(p.weekly[w.start] ?? zeroWeek), [field]: v ?? 0 } } }))} /></td>)}
        <td>{show(w.net)}</td><td>{show(w.accumulated)}</td><td data-testid="week-target">{show(w.goal)}</td><td>{show(w.gap)}</td><td>{show(w.remaining)}</td><td className="needs-daily-cell">{show(w.daily)}</td><td>{show(w.attained, percent)}</td>
      </tr>)}</tbody>
      <tfoot><tr><th scope="row" colSpan={4}>Total</th><td>{show(totals.entered)}</td><td>{show(totals.cancelled)}</td><td>{show(totals.lost)}</td><td>{show(totals.net)}</td><td colSpan={6} /></tr></tfoot>
    </Sheet>
    <Sheet id="needs-team" title="Por equipa">
      <thead><tr><th scope="col">Equipa</th>{sellerHeaders.map((s) => <th scope="col" key={s}>{s}</th>)}</tr></thead>
      <tbody><tr><th scope="row">D2D Consulting</th><td>{show(team.target)}</td><td>{show(team.net)}</td><Performance row={team} /></tr></tbody>
    </Sheet>
    <Sheet id="needs-sellers" title="Por comercial" action={editable && <button type="button" className="btn btn-primary" onClick={() => update((p) => ({ ...p, sellers: [...p.sellers, newSeller()] }))}><Plus size={16} aria-hidden="true" /> Adicionar comercial</button>}>
      <thead><tr><th scope="col">Comercial</th>{sellerHeaders.map((s) => <th scope="col" key={s}>{s}</th>)}{editable && <th scope="col" aria-label="Ações" />}</tr></thead>
      <tbody>{sellers.map((s, index) => <tr key={s.id}>
        <td>{editable ? <input type="text" className="input needs-entry needs-name" value={s.name} maxLength={120} placeholder="Nome do comercial" aria-label={`Nome do comercial ${index + 1}`} onChange={(e) => { const name = e.target.value; update((p) => ({ ...p, sellers: p.sellers.map((r) => r.id === s.id ? { ...r, name } : r) })); }} /> : s.name || "–"}</td>
        {(["target", "net"] as const).map((field) => <td key={field}><Quantity label={`${field === "target" ? "Objetivo" : "Ao dia"} — comercial ${index + 1}`} value={s[field]} editable={editable} signed={field === "net"} onChange={(v) => update((p) => ({ ...p, sellers: p.sellers.map((r) => r.id === s.id ? { ...r, [field]: v ?? 0 } : r) }))} /></td>)}
        <Performance row={s} />
        {editable && <td><button type="button" className="btn-icon hover:text-danger" aria-label={`Remover ${s.name.trim() || `comercial ${index + 1}`}`} onClick={() => update((p) => ({ ...p, sellers: p.sellers.filter((r) => r.id !== s.id) }))}><X size={16} aria-hidden="true" /></button></td>}
      </tr>)}
      {sellers.length === 0 && <tr><td colSpan={editable ? 8 : 7}>Sem comerciais.</td></tr>}</tbody>
      <tfoot><tr><th scope="row">Total</th><td>{show(team.target)}</td><td>{show(team.net)}</td><Performance row={team} />{editable && <td />}</tr></tfoot>
    </Sheet>
    <section className="card needs-verification" aria-labelledby="needs-checks">
      <div><h2 id="needs-checks">Verificações</h2><p>Ao dia dos comerciais ({show(team.net)}) menos o das semanas ({show(totals.net)}).</p></div>
      <span role="status" className={difference === 0 ? "needs-ok" : "needs-difference"}>{difference === 0 ? <CheckCircle2 size={17} aria-hidden="true" /> : <CircleAlert size={17} aria-hidden="true" />}{difference === 0 ? "OK" : `Diferença: ${show(difference)}`}</span>
    </section>
    {editable && <footer className="needs-footer">
      <button type="button" className="btn btn-ghost" onClick={() => setReset("numbers")}><RotateCcw size={15} aria-hidden="true" /> Repor a zero</button>
      <button type="button" className="btn btn-danger" onClick={() => setReset("all")}><Trash2 size={15} aria-hidden="true" /> Limpar tudo</button>
    </footer>}
    {reset && <Modal open title={reset === "numbers" ? "Repor a zero?" : "Limpar tudo?"} onClose={() => setReset(null)}>
      <p className="text-ink-2">{reset === "numbers" ? "Repõe os parâmetros e os valores do mês selecionado, mantendo os nomes dos comerciais." : "Apaga valores, nomes e feriados adicionais do mês selecionado. Os outros meses mantêm-se."}</p>
      <div className="mt-5 flex flex-wrap justify-end gap-2"><button type="button" className="btn btn-ghost" onClick={() => setReset(null)}>Cancelar</button><button type="button" className="btn btn-danger" onClick={resetMonth}>{reset === "numbers" ? "Repor a zero" : "Limpar tudo"}</button></div>
    </Modal>}
  </div>;
}

export default function NecessidadesPage() {
  const me = useMe();
  if (me.isLoading) return <div className="skeleton h-64 rounded-[14px]" />;
  const permission = me.data?.permissions?.necessidades;
  if (!me.data || !permission?.view) return <PageHeader title="Necessidades" subtitle="Não foi possível confirmar o acesso a esta página." />;
  return <Calculator key={me.data.id} storageKey={`rzenergy:necessidades:v1:${me.data.id}`} editable={permission.edit && !permission.readOnly} />;
}
