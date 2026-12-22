import { useState, type FormEvent, type ReactNode } from "react";
import { Link } from "wouter";
import { COMMERCIAL_AREAS, COMMERCIAL_STATUSES, COMMERCIAL_TABS, commercialModule, commercialPath, type CommercialBrand, type CommercialTab } from "../../shared/commercial-areas";
import { PageHeader, Pill } from "../components/ui/kit";
import { useMe } from "../queries/me";
import { useCommercialClients, useCommercialOptions, useCommercialPeople, useCommercialSales, useCommercialSummary, useSaveCommercialClient, useSaveCommercialSale, type SalesFilter } from "../queries/commercial-areas";

const panel = "rounded-xl border border-line bg-surface/60 p-4";
const input = "w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink focus:outline-volt";
const button = "rounded-lg border border-line px-3 py-2 text-sm hover:border-volt hover:text-volt disabled:opacity-40";
const primary = `${button} border-volt/40 font-medium text-volt`;
const today = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Lisbon", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
type Status = (typeof COMMERCIAL_STATUSES)[number];
const tone: Record<Status, string> = { "Em análise": "amber", Ativa: "green", Cancelada: "red" };
type Person = { id?: string; name: string; phone: string; sellerId: number };
type Sale = { id?: string; clientId: string; sellerId: number; date: string; product: string; status: Status };

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="grid gap-1 text-sm text-ink-2">{label}{children}</label>;
}
function Notice({ children, error }: { children: ReactNode; error?: boolean }) {
  return <p role={error ? "alert" : "status"} className={`${panel} mt-3 text-sm ${error ? "text-red-400" : "text-ink-2"}`}>{children}</p>;
}
function Table({ headers, children }: { headers: string[]; children: ReactNode }) {
  return <div className="overflow-x-auto rounded-xl border border-line"><table className="w-full text-left text-sm [&_th]:whitespace-nowrap [&_th]:bg-surface [&_th]:font-medium [&_td]:border-t [&_td]:border-line [&_td]:align-top [&_td]:p-3 [&_th]:p-3">
    <thead><tr>{headers.map((header) => <th key={header} scope="col">{header}</th>)}</tr></thead><tbody>{children}</tbody>
  </table></div>;
}
function Pager({ page, more, change }: { page: number; more: boolean; change: (p: number) => void }) {
  if (!page && !more) return null;
  return <div className="mt-3 flex flex-wrap items-center gap-3 text-sm"><button className={button} disabled={!page} onClick={() => change(page - 1)}>Anterior</button><span>Página {page + 1}</span><button className={button} disabled={!more || page >= 10000} onClick={() => change(page + 1)}>Seguinte</button></div>;
}
function selectedSeller(rows: { id: number }[], id: number) {
  return id ? (rows.some((row) => row.id === id) ? id : 0) : (rows.length === 1 ? rows[0].id : 0);
}
function Seller({ rows, value, onChange, optional = false }: { rows: { id: number; name: string }[]; value: number; onChange: (value: number) => void; optional?: boolean }) {
  return <select className={input} required={!optional} value={value || ""} onChange={(event) => onChange(Number(event.target.value))}>
    <option value="">{optional ? "Todos" : "Selecionar comercial"}</option>{rows.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
  </select>;
}
function EditorActions({ pending, cancel }: { pending: boolean; cancel: () => void }) {
  return <div className="flex gap-2"><button type="submit" className={primary} disabled={pending}>{pending ? "A guardar…" : "Guardar"}</button><button type="button" className={button} disabled={pending} onClick={cancel}>Cancelar</button></div>;
}

function ClientPage({ brand, editable }: { brand: CommercialBrand; editable: boolean }) {
  const [page, setPage] = useState(0);
  const [search, setSearch] = useState("");
  const [edit, setEdit] = useState<Person | null>(null);
  const rows = useCommercialClients(brand, page, search);
  const people = useCommercialPeople(brand, "clientes", editable && !!edit);
  const sellers = people.data ?? [];
  const sellerId = selectedSeller(sellers, edit?.sellerId ?? 0);
  const save = useSaveCommercialClient();
  const open = (value: Person) => { save.reset(); setEdit(value); };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (edit && sellerId && !save.isPending) save.mutate({ brand, ...edit, sellerId }, { onSuccess: () => { setPage(0); setEdit(null); } });
  };
  return <div className="grid gap-4">
    <div className="flex flex-wrap items-end justify-between gap-3"><Field label="Pesquisar cliente"><input className={input} maxLength={160} value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); }} /></Field>
      {editable && <button className={primary} onClick={() => open({ name: "", phone: "", sellerId: 0 })}>Novo cliente</button>}</div>
    {edit && <form className={`${panel} grid gap-3`} onSubmit={submit}>
      <h2 className="font-semibold">{edit.id ? "Editar cliente" : "Novo cliente"}</h2>
      {people.isLoading ? <Notice>A carregar comerciais…</Notice> : people.isError ? <Notice error>Não foi possível carregar os comerciais.</Notice> : <>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Nome"><input className={input} value={edit.name} maxLength={160} required onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
          <Field label="Telefone (opcional)"><input className={input} type="tel" value={edit.phone} maxLength={40} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} /></Field>
          <Field label="Comercial"><Seller rows={sellers} value={sellerId} onChange={(id) => setEdit({ ...edit, sellerId: id })} /></Field>
        </div>
        {!sellers.length && <Notice>Não há comerciais ativos disponíveis neste operador.</Notice>}
        <EditorActions pending={save.isPending} cancel={() => setEdit(null)} />
      </>}
      {(people.isLoading || people.isError) && <div><button type="button" className={button} onClick={() => setEdit(null)}>Cancelar</button></div>}
      {save.isError && <Notice error>{save.error.message}</Notice>}
    </form>}
    {save.isSuccess && !edit && <Notice>Cliente guardado.</Notice>}
    {rows.isLoading ? <Notice>A carregar clientes…</Notice> : rows.isError ? <Notice error>Não foi possível carregar os clientes.</Notice> : rows.data?.rows.length ? <Table headers={["Cliente", "Telefone", "Comercial", ...(editable ? ["Ações"] : [])]}>
      {rows.data.rows.map((row) => <tr key={row.id}><td>{row.name}</td><td>{row.phone || "—"}</td><td>{row.seller}</td>{editable && <td><button className={button} onClick={() => open(row)}>Editar</button></td>}</tr>)}
    </Table> : <Notice>Nenhum cliente encontrado.</Notice>}
    <Pager page={page} more={rows.data?.more ?? false} change={setPage} />
  </div>;
}

function SaleEditor({ brand, initial, cancel, done }: { brand: CommercialBrand; initial: Sale; cancel: () => void; done: () => void }) {
  const [edit, setEdit] = useState(initial);
  const [search, setSearch] = useState("");
  const people = useCommercialPeople(brand, "vendas", true);
  const choices = useCommercialOptions(brand, search, edit.clientId, true);
  const clients = choices.data ?? [];
  const sellers = people.data ?? [];
  const sellerId = selectedSeller(sellers, edit.sellerId);
  const save = useSaveCommercialSale();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!save.isPending && clients.some((client) => client.id === edit.clientId) && sellerId) save.mutate({ brand, ...edit, sellerId }, { onSuccess: done });
  };
  return <form className={`${panel} grid gap-3`} onSubmit={submit}>
    <h2 className="font-semibold">{initial.id ? "Editar venda" : "Nova venda"}</h2>
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      <Field label="Pesquisar cliente"><input className={input} value={search} maxLength={160} onChange={(e) => setSearch(e.target.value)} /></Field>
      <Field label="Cliente"><select className={input} required value={clients.some((c) => c.id === edit.clientId) ? edit.clientId : ""} onChange={(e) => setEdit({ ...edit, clientId: e.target.value })}>
        <option value="">{choices.isLoading ? "A carregar…" : "Selecionar cliente"}</option>{clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
      <Field label="Comercial"><Seller rows={sellers} value={sellerId} onChange={(id) => setEdit({ ...edit, sellerId: id })} /></Field>
      <Field label="Data"><input className={input} type="date" required value={edit.date} onChange={(e) => setEdit({ ...edit, date: e.target.value })} /></Field>
      <Field label="Produto / pacote"><input className={input} required maxLength={160} value={edit.product} onChange={(e) => setEdit({ ...edit, product: e.target.value })} /></Field>
      <Field label="Estado"><select className={input} value={edit.status} onChange={(e) => setEdit({ ...edit, status: e.target.value as Status })}>{COMMERCIAL_STATUSES.map((status) => <option key={status}>{status}</option>)}</select></Field>
    </div>
    {!clients.length && !choices.isLoading && !choices.isError && <p className="text-sm text-ink-2">Nenhum cliente encontrado. <Link className="text-volt" to={commercialPath(brand, "clientes")}>Abrir Clientes</Link></p>}
    {choices.isError || people.isError ? <Notice error>Não foi possível carregar as opções.</Notice> : people.isLoading ? <Notice>A carregar comerciais…</Notice> : null}
    {!sellers.length && !people.isLoading && !people.isError && <Notice>Não há comerciais ativos disponíveis neste operador.</Notice>}
    <EditorActions pending={save.isPending} cancel={cancel} />
    {save.isError && <Notice error>{save.error.message}</Notice>}
  </form>;
}

function SalesPage({ brand, editable, filtered }: { brand: CommercialBrand; editable: boolean; filtered: boolean }) {
  const [page, setPage] = useState(0);
  const [edit, setEdit] = useState<Sale | null>(null);
  const [message, setMessage] = useState("");
  const [draft, setDraft] = useState<SalesFilter>({});
  const [applied, setApplied] = useState<SalesFilter>({});
  const people = useCommercialPeople(brand, "filtragem", filtered);
  const sales = useCommercialSales(brand, filtered, page, applied);
  const open = (value: Sale) => { setMessage(""); setEdit(value); };
  return <div className="grid gap-4">
    {filtered && <form className={`${panel} grid gap-3`} onSubmit={(e) => { e.preventDefault(); setApplied(draft); setPage(0); }}>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <Field label="De"><input className={input} type="date" max={draft.to} value={draft.from ?? ""} onChange={(e) => setDraft({ ...draft, from: e.target.value || undefined })} /></Field>
        <Field label="Até"><input className={input} type="date" min={draft.from} value={draft.to ?? ""} onChange={(e) => setDraft({ ...draft, to: e.target.value || undefined })} /></Field>
        <Field label="Estado"><select className={input} value={draft.status ?? ""} onChange={(e) => setDraft({ ...draft, status: (e.target.value || undefined) as Status | undefined })}><option value="">Todos</option>{COMMERCIAL_STATUSES.map((status) => <option key={status}>{status}</option>)}</select></Field>
        <Field label="Comercial"><Seller optional rows={people.data ?? []} value={draft.sellerId ?? 0} onChange={(sellerId) => setDraft({ ...draft, sellerId: sellerId || undefined })} /></Field>
        <Field label="Produto / pacote"><input className={input} maxLength={160} value={draft.product ?? ""} onChange={(e) => setDraft({ ...draft, product: e.target.value || undefined })} /></Field>
      </div>
      <div className="flex gap-2"><button className={primary}>Aplicar filtros</button><button className={button} type="button" onClick={() => { setDraft({}); setApplied({}); setPage(0); }}>Limpar</button></div>
      {people.isError ? <Notice error>Não foi possível carregar os comerciais.</Notice> : people.isLoading ? <Notice>A carregar comerciais…</Notice> : null}
    </form>}
    {editable && <div><button className={primary} onClick={() => open({ clientId: "", sellerId: 0, date: today(), product: "", status: "Em análise" })}>Nova venda</button></div>}
    {edit && <SaleEditor key={edit.id ?? "new"} brand={brand} initial={edit} cancel={() => setEdit(null)} done={() => { setEdit(null); setMessage("Venda guardada."); setPage(0); }} />}
    {message && <Notice>{message}</Notice>}
    {sales.isLoading ? <Notice>A carregar vendas…</Notice> : sales.isError ? <Notice error>{sales.error.message}</Notice> : sales.data?.rows.length ? <Table headers={["Data", "Cliente", "Comercial", "Produto / pacote", "Estado", ...(editable ? ["Ações"] : [])]}>
      {sales.data.rows.map((row) => <tr key={row.id}><td>{row.date.split("-").reverse().join("/")}</td><td>{row.client}</td><td>{row.seller}</td><td>{row.product}</td><td><Pill tone={tone[row.status]}>{row.status}</Pill></td>{editable && <td><button className={button} onClick={() => open(row)}>Editar</button></td>}</tr>)}
    </Table> : <Notice>Nenhuma venda encontrada.</Notice>}
    <Pager page={page} more={sales.data?.more ?? false} change={setPage} />
  </div>;
}

const subtitles: Record<CommercialTab, string> = {
  painel: "Resumo comercial do mês selecionado.", clientes: "Clientes e contactos desta marca.", vendas: "Registo de vendas e acompanhamento de estados.",
  relatorios: "Vendas por comercial e estado no mês selecionado.", evolucao: "Vendas por mês nos últimos 12 meses.",
  comparativo: "Compare o mês selecionado com o mês anterior.", filtragem: "Pesquise vendas por data, comercial, estado ou produto.",
};
const monthName = (month: string) => new Intl.DateTimeFormat("pt-PT", { month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`));
const emptyTotals = () => ({ "Em análise": 0, Ativa: 0, Cancelada: 0 });
const total = (stats: Record<Status, number>) => COMMERCIAL_STATUSES.reduce((sum, status) => sum + stats[status], 0);

function Summary({ brand, tab, month }: { brand: CommercialBrand; tab: "painel" | "relatorios" | "evolucao" | "comparativo"; month: string }) {
  const result = useCommercialSummary(brand, tab, month);
  if (!/^(19\d{2}|20\d{2})-(0[1-9]|1[0-2])$/.test(month)) return <Notice>Selecione um mês válido.</Notice>;
  if (result.isLoading) return <Notice>A carregar indicadores…</Notice>;
  if (result.isError || !result.data) return <Notice error>Não foi possível carregar os indicadores.</Notice>;
  const months = tab === "evolucao" ? 12 : tab === "comparativo" ? 2 : 1;
  const [year, ordinal] = month.split("-").map(Number);
  const series = Array.from({ length: months }, (_, i) => new Date(Date.UTC(year, ordinal - months + i, 1)).toISOString().slice(0, 7));
  const grouped = new Map(series.map((key) => [key, emptyTotals()]));
  for (const row of result.data.rows) {
    const target = grouped.get(row.month);
    if (target) target[row.status] = row.total;
  }
  const current = grouped.get(month)!;
  const sellers = new Map<number, { name: string; totals: Record<Status, number> }>();
  for (const row of result.data.sellers) {
    const seller = sellers.get(row.sellerId) ?? { name: row.seller, totals: emptyTotals() };
    seller.totals[row.status] = row.total;
    sellers.set(row.sellerId, seller);
  }
  const cells = (totals: Record<Status, number>) => <>{COMMERCIAL_STATUSES.map((status) => <td key={status}>{totals[status]}</td>)}<td className="font-semibold">{total(totals)}</td></>;
  if (tab === "painel") return <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
    {[["Vendas registadas", total(current)] as const, ...COMMERCIAL_STATUSES.map((status) => [status, current[status]] as const)].map(([label, value]) => <div className={panel} key={label}><p className="text-sm text-ink-2">{label}</p><p className="mt-2 text-3xl font-semibold tabular-nums">{value}</p></div>)}
  </div>;
  if (tab === "relatorios") return sellers.size ? <Table headers={["Comercial", ...COMMERCIAL_STATUSES, "Total"]}>
    {[...sellers.entries()].map(([id, seller]) => <tr key={id}><td>{seller.name}</td>{cells(seller.totals)}</tr>)}<tr className="font-semibold"><td>Total</td>{cells(current)}</tr>
  </Table> : <Notice>Sem vendas no mês selecionado.</Notice>;
  const delta = total(current) - total(grouped.get(series[0])!);
  const peak = Math.max(1, ...[...grouped.values()].map(total));
  return <div className="grid gap-3">
    {tab === "comparativo" && <div className={panel}><p className="text-sm text-ink-2">Diferença face ao mês anterior</p><p className="mt-1 text-2xl font-semibold tabular-nums">{delta > 0 ? `+${delta}` : delta} vendas</p></div>}
    {tab === "evolucao" && <div className={`${panel} grid gap-2`} aria-hidden="true">
      {series.map((key) => <div key={key} className="grid grid-cols-[6rem_1fr_2rem] items-center gap-3 text-sm"><span>{monthName(key)}</span><div className="h-2 rounded bg-line"><div className="h-2 rounded bg-volt" style={{ width: `${100 * total(grouped.get(key)!) / peak}%` }} /></div><span className="text-right tabular-nums">{total(grouped.get(key)!)}</span></div>)}
    </div>}
    <Table headers={["Mês", ...COMMERCIAL_STATUSES, "Total"]}>{series.map((key) => <tr key={key}><td>{monthName(key)}</td>{cells(grouped.get(key)!)}</tr>)}</Table>
  </div>;
}

export default function CommercialAreaPage({ brand, tab }: { brand: CommercialBrand; tab: CommercialTab }) {
  const area = COMMERCIAL_AREAS[brand];
  const permission = useMe().data?.permissions[commercialModule(brand, tab)];
  const editable = !!permission?.view && !!permission.edit;
  const [month, setMonth] = useState(() => today().slice(0, 7));
  const analytics = tab !== "clientes" && tab !== "vendas" && tab !== "filtragem";
  return <>
    <PageHeader eyebrow={`${area.section} · ${area.label}`} title={tab === "painel" ? `Painel ${area.label}` : COMMERCIAL_TABS[tab].label} subtitle={subtitles[tab]}>
      {analytics && <Field label="Mês de referência"><input className={input} type="month" min="1900-01" max="2099-12" value={month} onChange={(e) => setMonth(e.target.value)} /></Field>}
    </PageHeader>
    {tab === "clientes" ? <ClientPage brand={brand} editable={editable} /> : tab === "vendas" || tab === "filtragem" ? <SalesPage brand={brand} editable={tab === "vendas" && editable} filtered={tab === "filtragem"} /> : <Summary brand={brand} tab={tab} month={month} />}
  </>;
}
