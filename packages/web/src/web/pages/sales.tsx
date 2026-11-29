import { companyKindLabel, salesSector, serviceLabel, telecomOptions, typeIdOf, type SalesSector } from "../../api/shared/workspace-config";
import { useWorkspace } from "../queries/workspace";
import { areaLink, salesContext } from "../lib/work-areas";
import { downloadSales, norm } from "../lib/sale-import";
import { useEffect, useMemo, useState } from "react";
import { Plus, Pencil, Trash2, Download, FileSpreadsheet } from "lucide-react";
import { Link, useSearch } from "wouter";
import { useOrders, useRemoveOrders, useSetOrderStatus } from "../queries/sales";
import { ConfirmDeleteModal, RowBox, SelectAllBox, SelectionBar, useSelection } from "../components/bulk-select";
import { useMe } from "../queries/me";
import { PageHeader, Modal, SearchBox, Empty, TableSkeleton, Tabs, Stat, Pagination, Field } from "../components/ui/kit";
import { SALE_STATUS } from "../lib/labels";
import { errMsg, fmtDate } from "../lib/format";
import { SALE_STATUS as STATUS_LIST } from "../../api/shared/client-forms";
import { SaleForm } from "../components/sale-form";
import { MonthYearFilter } from "../components/month-year-filter";
import { EmployeeFilter } from "../components/employee-filter";
import { TeamFilter, useTeamIds, useTeamMatcher } from "../components/team-filter";
import { ServiceFilter, TelecomServiceFilter } from "../components/service-filter";
import { SERVICE_LABELS } from "../../api/shared/client-forms";

type Order = NonNullable<ReturnType<typeof useOrders>["data"]>[number];

/** Agrupamento dos estados da venda para os separadores e indicadores. */
const GROUPS = {
  curso: ["Prospeção", "Pré-Venda", "Control", "Backoffice", "Pedido de Fornecimento"],
  fornecimento: ["Em Fornecimento"],
  baixa: ["Pedido de Baixa", "Baixa"],
  anulado: ["Anulado"],
} as const;
type Group = keyof typeof GROUPS;
const inGroup = (g: Group, status: string) => (GROUPS[g] as readonly string[]).includes(status);

const statusColor = (s: string) => SALE_STATUS[s]?.color ?? "var(--ink-3)";

const gasStatus = (o: Order) => {
  const v = o.details?.saleStatusGas;
  return typeof v === "string" && v ? v : "Prospeção";
};

function StatusSelect({ value, onChange, label, disabled }: { value: string; onChange: (v: string) => void; label?: string; disabled?: boolean }) {
  const c = statusColor(value);
  return (
    <div className="flex items-center gap-1.5">
      {label && <span className="w-7 text-[10.5px] uppercase tracking-wide text-ink-3">{label}</span>}
      <select
        aria-label={label ? `Estado da venda ${label}` : "Estado da venda"}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className="cursor-pointer appearance-none rounded-full border bg-transparent px-2.5 py-[3px] text-[11.5px] font-medium outline-none"
        style={{ color: c, borderColor: `color-mix(in srgb, ${c} 30%, transparent)`, background: `color-mix(in srgb, ${c} 9%, transparent)` }}
      >
        {!STATUS_LIST.includes(value) && <option value={value} className="bg-surface text-ink">{value}</option>}
        {STATUS_LIST.map((s) => <option key={s} value={s} className="bg-surface text-ink">{s}</option>)}
      </select>
    </div>
  );
}

const PAGE_SIZE = 20;
const UNCLASSIFIED = "_unclassified";

/** Nº de contrato guardado em `details` (campo opcional, texto livre). */
function contractNo(o: Order) {
  const v = o.details?.contractNumber;
  return typeof v === "string" ? v.toLowerCase() : "";
}

export default function SalesPage() {
  const me = useMe();
  const orders = useOrders();
  const ordersError: unknown = orders.error;
  const setStatus = useSetOrderStatus();
  const isAdmin = me.data?.role === "admin";
  const write = me.data?.permissions.vendas?.edit === true;
  const workspace = useWorkspace();
  const config = workspace.data?.config;
  const search = useSearch();
  const area = config && salesContext(search, config);
  const [sectorChoice, setSector] = useState<SalesSector | "">(() => new URLSearchParams(search).get("setor") === "telecom" ? "telecom" : "");
  const [telecomChoice, setTelecom] = useState("");
  const [supplierFilter, setSupplierFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [customFilter, setCustomFilter] = useState("");
  const [customSearch, setCustomSearch] = useState("");
  const [columnSelections, setColumnSelections] = useState<Record<string, boolean>>({});
  const [exportError, setExportError] = useState<string>();
  const [exporting, setExporting] = useState(false);
  const customFields = config?.fields ?? [];
  const activeFilter = customFields.find((f) => f.key === customFilter);
  const columns = customFields.filter((f) => columnSelections[f.key] ?? !f.archived);
  const typeOf = (o: Order) => config?.types.find((t) => t.id === typeIdOf(o.details));
  const fieldText = (v: unknown) => v === true ? "Sim" : v === false ? "Não" : String(v ?? "");
  const suppliers = [...new Set([...(config?.suppliers ?? []), ...(orders.data ?? []).map((o) => o.supplier)])];
  const supplier = area?.supplier ?? supplierFilter;
  const sector = supplier ? salesSector(config, supplier) : sectorChoice;
  const telecomOptionsForView = config ? telecomOptions(config).filter((s) => !supplier || s.operators.includes(supplier) || orders.data?.some((o) => o.supplier === supplier && o.service === s.id)) : [];
  const telecom = telecomOptionsForView.some((s) => s.id === telecomChoice) ? telecomChoice : "";
  const supplierOptions = suppliers.filter((name) => !sectorChoice || salesSector(config, name) === sectorChoice);
  const changeSector = (v: typeof sectorChoice) => { setSector(v); setSupplierFilter(""); setTelecom(""); };
  async function exportList() {
    if (!config) return;
    setExportError(undefined); setExporting(true);
    try { await downloadSales(list, config); } catch (error) { setExportError(errMsg(error)); } finally { setExporting(false); }
  }
  const [q, setQ] = useState("");
  const [tab, setTab] = useState<"todas" | Group>("todas");
  const [month, setMonth] = useState("");
  const [seller, setSeller] = useState<number | null>(null);
  const [team, setTeam] = useState<number | null>(null);
  const teamIds = useTeamIds(team, month || undefined);
  const inTeam = useTeamMatcher(team);
  const [services, setServices] = useState<string[]>(SERVICE_LABELS);
  const [edit, setEdit] = useState<Order | null | "new">(null);
  const [page, setPage] = useState(1);

  const scoped = useMemo(
    () => (orders.data ?? []).filter((o) => (!supplier || o.supplier === supplier) && (!typeFilter || (typeIdOf(o.details) ?? UNCLASSIFIED) === typeFilter) && (!activeFilter || !customSearch.trim() || norm(fieldText(o.details?.[activeFilter.key])).includes(norm(customSearch))) && (!month || o.date.startsWith(month)) && (seller == null || o.sellerId === seller) && (inTeam == null || inTeam(o.sellerId, o.date)) && (!sector || salesSector(config, o.supplier) === sector) && (sector === "telecom" ? !telecom || o.service === telecom : sector !== "energia" || services.length === SERVICE_LABELS.length || services.includes(o.service ?? "")) && !(o.details?.w2l === true && o.details?.w2lAdvanced !== true)),
    [orders.data, month, seller, services, inTeam, supplier, typeFilter, activeFilter, customSearch, sector, telecom, config],
  );
  const list = useMemo(() => {
    const s = q.toLowerCase();
    return scoped.filter(
      (o) =>
        (tab === "todas" || inGroup(tab, o.status)) &&
        (!s || o.number.toLowerCase().includes(s) || o.clientName.toLowerCase().includes(s) || (o.sellerName ?? "").toLowerCase().includes(s) || (o.clientNif ?? "").includes(s) || (serviceLabel(config, o.service) ?? "").toLowerCase().includes(s) || contractNo(o).includes(s)),
    );
  }, [scoped, q, tab, config]);
  useEffect(() => setPage(1), [q, tab, month, seller, team, services, supplier, typeFilter, customFilter, customSearch, sector, telecom]);
  const paged = list.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const cnt = (g: "todas" | Group) => scoped.filter((o) => g === "todas" || inGroup(g, o.status)).length;
  const listIds = useMemo(() => paged.map((o) => o.id), [paged]);
  const sel = useSelection(listIds);
  const removeMany = useRemoveOrders();
  const [toDelete, setToDelete] = useState<Order[] | null>(null);

  if (!config && new URLSearchParams(search).has("area")) {
    return (
      <div>
        <PageHeader eyebrow="Vendas" title="Vendas" />
        {workspace.isError ? <div className="card p-4"><p>Não foi possível carregar a configuração desta área.</p><button className="btn mt-3" onClick={() => void workspace.refetch()}>Tentar novamente</button></div> : <TableSkeleton />}
      </div>
    );
  }

  if (orders.error) {
    return (
      <div>
        <PageHeader eyebrow="Vendas" title="Vendas" />
        <div className="card"><Empty title="Sem acesso" text={errMsg(orders.error)} /></div>
      </div>
    );
  }

  return (
    <div>
      <PageHeader eyebrow="Vendas" title={area?.supplier ? `Vendas · ${area.supplier}` : "Vendas"} subtitle={area?.supplier ? companyKindLabel(sector === "telecom" ? "operador" : "comercializador") : undefined}>
        {area?.supplier && <Link href="/vendas" className="btn">Todas as vendas</Link>}
        <button className="btn" disabled={!list.length || !config || exporting} onClick={() => void exportList()}><Download size={15} /> {exporting ? "A exportar…" : "Exportar Excel"}</button>
        {isAdmin && write && <Link href={area ? areaLink("/vendas/importar", area.id) : "/vendas/importar"} className="btn"><FileSpreadsheet size={15} /> Importar Excel</Link>}
        {write && <button className="btn btn-primary" onClick={() => setEdit("new")}><Plus size={15} /> Nova venda</button>}
      </PageHeader>

      {exportError && <p role="alert" className="mb-4 text-sm text-danger">{exportError}</p>}
      <div className="mb-5 grid grid-cols-2 gap-4 xl:grid-cols-4">
        <Stat delay={0} label="Em Fornecimento" value={cnt("fornecimento")} accent="var(--volt)" sub="vendas ativas" />
        <Stat delay={40} label="Em curso" value={cnt("curso")} accent="var(--sky)" sub="prospeção até pedido de fornecimento" />
        <Stat delay={80} label="Baixas" value={cnt("baixa")} accent="var(--amber)" sub="pedido de baixa e baixa" />
        <Stat delay={120} label="Anuladas" value={cnt("anulado")} accent="var(--danger)" sub="vendas anuladas" />
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Tabs value={tab} onChange={setTab} items={[
          { key: "todas", label: "Todas", count: cnt("todas") },
          { key: "curso", label: "Em curso", count: cnt("curso") },
          { key: "fornecimento", label: "Em Fornecimento", count: cnt("fornecimento") },
          { key: "baixa", label: "Baixas", count: cnt("baixa") },
          { key: "anulado", label: "Anuladas", count: cnt("anulado") },
        ]} />
        <div className="ml-auto flex flex-wrap gap-2">
          {sector === "telecom" ? <TelecomServiceFilter options={telecomOptionsForView} value={telecom} onChange={setTelecom} /> : sector === "energia" ? <ServiceFilter value={services} onChange={setServices} /> : null}
          {isAdmin && <TeamFilter value={team} onChange={setTeam} month={month || undefined} />}
          {isAdmin && <EmployeeFilter month={month} value={seller} onChange={setSeller} onlyIds={teamIds} />}
          <MonthYearFilter value={month} onChange={setMonth} allowAll />
          <SearchBox value={q} onChange={setQ} placeholder="Nº, contrato, cliente, NIF, vendedor…" />
        </div>
      </div>

      <div className="mb-4 flex flex-wrap items-end gap-3">
        {!area?.supplier && <>
          <Field label="Setor" className="min-w-40"><select aria-label="Setor" className="input" value={sectorChoice} onChange={(e) => changeSector(e.target.value as typeof sectorChoice)}><option value="">Todos os setores</option><option value="energia">Energia</option><option value="telecom">Telecomunicações</option></select></Field>
          <Field label={sectorChoice === "telecom" ? "Operador" : sectorChoice === "energia" ? "Comercializador" : "Empresa"} className="min-w-40"><select aria-label="Filtrar por empresa" className="input" value={supplierFilter} onChange={(e) => { setSupplierFilter(e.target.value); setTelecom(""); }}><option value="">Todas</option>{supplierOptions.map((s) => <option key={s}>{s}</option>)}</select></Field>
        </>}
        <Field label="Tipo de venda" className="min-w-40"><select className="input" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}><option value="">Todos</option><option value={UNCLASSIFIED}>Sem classificação</option>{config?.types.map((t) => <option key={t.id} value={t.id}>{t.label}{t.archived ? " (arquivado)" : ""}</option>)}</select></Field>
        {!!customFields.length && <>
          <Field label="Filtrar por campo" className="min-w-40"><select className="input" value={customFilter} onChange={(e) => { setCustomFilter(e.target.value); setCustomSearch(""); }}><option value="">Escolher campo</option>{customFields.map((f) => <option key={f.key} value={f.key}>{f.label}{f.archived ? " (arquivado)" : ""}</option>)}</select></Field>
          {activeFilter && <Field label={`Valor: ${activeFilter.label}`} className="min-w-40">{activeFilter.kind === "yesno" ? <select className="input" value={customSearch} onChange={(e) => setCustomSearch(e.target.value)}><option value="">Todos</option><option>Sim</option><option>Não</option></select> : <input className="input" type={activeFilter.kind === "date" ? "date" : "search"} value={customSearch} onChange={(e) => setCustomSearch(e.target.value)} />}</Field>}
          <details className="relative"><summary className="btn cursor-pointer">Colunas personalizadas</summary><div className="card absolute right-0 z-10 mt-2 grid min-w-48 gap-2 p-3 shadow-xl">{customFields.map((f) => <label key={f.key} className="flex gap-2 text-xs"><input type="checkbox" checked={columns.includes(f)} onChange={(e) => setColumnSelections((prev) => ({ ...prev, [f.key]: e.target.checked }))} />{f.label}{f.archived ? " (arquivado)" : ""}</label>)}</div></details>
        </>}
      </div>
      {isAdmin && <SelectionBar count={sel.selected.length} total={paged.length} noun={["venda", "vendas"]} onClear={sel.clear} onDelete={() => setToDelete(list.filter((o) => sel.has(o.id)))} />}
      <div className="card overflow-hidden">
        {orders.isLoading ? <TableSkeleton cols={6} /> : orders.isError ? <Empty title="Não foi possível carregar" text={errMsg(ordersError)} /> : !list.length ? (
          <Empty title="Sem vendas" text="Nenhuma venda corresponde aos filtros." action={write && <button className="btn btn-primary" onClick={() => setEdit("new")}><Plus size={15} /> Nova venda</button>} />
        ) : (
          <>
            <div className="overflow-x-auto">
            <table className="tbl">
              <thead><tr>{isAdmin && <th className="w-10"><SelectAllBox label="Selecionar todas as vendas" checked={sel.all} indeterminate={sel.some} onChange={sel.toggleAll} /></th>}<th>Nº</th><th>Nº Contrato</th><th>Data</th><th>Cliente</th><th>Comercializador / Serviço</th><th>Tipo de venda</th><th>Vendedor</th>{columns.map((f) => <th key={f.key}>{f.label}</th>)}<th>Estado da venda</th><th aria-label="Ações" /></tr></thead>
              <tbody>
                {paged.map((o) => (
                  <tr key={o.id} className={sel.has(o.id) ? "bg-volt/5" : undefined}>
                    {isAdmin && <td className="w-10"><RowBox label={`Selecionar ${o.number}`} checked={sel.has(o.id)} onChange={() => sel.toggle(o.id)} /></td>}
                    <td className="num text-[12.5px] text-ink-2">{o.number}</td>
                    <td className="num text-[12.5px] text-ink-2">{contractNo(o) ? o.details?.contractNumber as string : "—"}</td>
                    <td className="num whitespace-nowrap text-[12.5px]">{fmtDate(o.date)}</td>
                    <td><div className="font-medium">{o.clientName}</div>{o.clientNif && <div className="num text-[11px] text-ink-3">{o.clientNif}</div>}</td>
                    <td className="text-[12.5px] text-ink-2">{[o.supplier, serviceLabel(config, o.service)].filter(Boolean).join(" · ") || "—"}</td>
                    <td className="text-[12.5px] text-ink-2">{typeOf(o)?.label ?? "—"}</td>
                    <td className="text-ink-2">{o.sellerName ?? "—"}</td>
                    {columns.map((f) => {
                      const value = o.details?.[f.key];
                      const display = f.kind === "date" && typeof value === "string" && value ? fmtDate(value) : fieldText(value);
                      return <td key={f.key} className="min-w-24 max-w-52 break-words text-[12.5px] text-ink-2">{display || "—"}</td>;
                    })}
                    <td>
                      {o.service === "DUAL" ? (
                        <div className="flex flex-col gap-1">
                          <StatusSelect disabled={!write} label="Luz" value={o.status} onChange={(v) => setStatus.mutate({ id: o.id, status: v })} />
                          <StatusSelect disabled={!write} label="Gás" value={gasStatus(o)} onChange={(v) => setStatus.mutate({ id: o.id, status: v, energy: "gas" })} />
                        </div>
                      ) : (
                        <StatusSelect disabled={!write} value={o.status} onChange={(v) => setStatus.mutate({ id: o.id, status: v })} />
                      )}
                    </td>
                    <td className="w-20 whitespace-nowrap">
                      {write && <button aria-label="Editar venda" className="btn-icon" onClick={() => setEdit(o)}><Pencil size={14} /></button>}
                      {isAdmin && <button aria-label={`Eliminar ${o.number}`} className="btn-icon hover:!text-danger" onClick={() => setToDelete([o])}><Trash2 size={14} /></button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
            <Pagination page={page} total={list.length} pageSize={PAGE_SIZE} onChange={setPage} />
          </>
        )}
      </div>

      <ConfirmDeleteModal
        open={toDelete !== null}
        title={toDelete?.length === 1 ? `Eliminar a venda ${toDelete[0].number}?` : `Eliminar ${toDelete?.length ?? 0} vendas?`}
        onClose={() => setToDelete(null)}
        onConfirm={async () => {
          const ids = (toDelete ?? []).map((o) => o.id);
          await removeMany.mutateAsync({ ids });
          sel.clear();
        }}
      >
        {toDelete?.length === 1 ? (
          <>A venda <strong className="text-ink">{toDelete[0].number}</strong> de <strong className="text-ink">{toDelete[0].clientName}</strong> e o seu histórico de estados vão ser eliminados. O cliente mantém-se.</>
        ) : (
          <>As <strong className="text-ink">{toDelete?.length}</strong> vendas selecionadas e o seu histórico de estados vão ser eliminados. Os clientes mantêm-se.</>
        )}
      </ConfirmDeleteModal>

      <Modal open={edit !== null} onClose={() => setEdit(null)} title={edit === "new" ? "Nova venda" : `Venda ${edit?.number ?? ""}`}>
        {edit !== null && write && <SaleForm key={edit === "new" ? `new-${area?.id ?? "geral"}` : edit.id} area={area} preferredSupplier={edit === "new" ? (supplier || undefined) : undefined} telecomOnly={edit === "new" && sector === "telecom"} initial={edit === "new" ? null : edit} onClose={() => setEdit(null)} isAdmin={isAdmin} />}
      </Modal>
    </div>
  );
}
