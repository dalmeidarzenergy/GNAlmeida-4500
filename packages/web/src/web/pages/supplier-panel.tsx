import { useState } from "react";
import { ArrowDownRight, ArrowUpRight, Receipt, ShoppingCart, Target, Zap } from "lucide-react";
import { SERVICE_LABELS } from "../../api/shared/client-forms";
import { companyKind, companyKindLabel, supplierPanelArea, telecomOptions, type Workspace, type WorkspaceArea } from "../../api/shared/workspace-config";
import { TrendChart } from "../components/charts";
import { MonthYearFilter } from "../components/month-year-filter";
import { SaleForm } from "../components/sale-form";
import { ServiceFilter, TelecomServiceFilter } from "../components/service-filter";
import { Avatar, Field, Modal, PageHeader, Progress, Stat, SubmitRow, Tabs } from "../components/ui/kit";
import { errMsg, fmtPct, monthLabel, thisMonth } from "../lib/format";
import { SALE_STATUS } from "../lib/labels";
import { canViewSupplierPanel } from "../lib/work-areas";
import { useMe } from "../queries/me";
import { useSetSupplierTarget, useSupplierPanel } from "../queries/sales";
import { useWorkspace } from "../queries/workspace";

type SupplierArea = WorkspaceArea & { supplier: string };
const intervals = [{ key: "3", label: "3 meses" }, { key: "6", label: "6 meses" }, { key: "12", label: "12 meses" }, { key: "0", label: "Todos" }] as const;
type Interval = typeof intervals[number]["key"];

function PanelMessage({ children }: { children: string }) {
  return <div role="status" className="card p-5 text-sm text-ink-2">{children}</div>;
}

function MonthDelta({ current, previous }: { current: number; previous: number }) {
  if (!previous) return <span>Sem histórico de comparação</span>;
  const change = (current - previous) / previous;
  return <span className={`inline-flex flex-wrap items-center gap-1 ${change >= 0 ? "text-volt" : "text-danger"}`}>
    {change >= 0 ? <ArrowUpRight size={13} /> : <ArrowDownRight size={13} />}
    {fmtPct(Math.abs(change))} <span className="text-ink-3">vs mês anterior</span>
  </span>;
}

type Option = { id: number; name: string };
function ScopeFilter({ label, all, options, value, onChange }: { label: string; all: string; options: Option[]; value: number | null; onChange: (id: number | null) => void }) {
  return <select aria-label={label} className="input h-10 w-auto max-w-full sm:max-w-56" value={value ?? ""} onChange={(event) => onChange(event.target.value ? Number(event.target.value) : null)}>
    <option value="">{all}</option>
    {value != null && !options.some((option) => option.id === value) && <option value={value}>Seleção atual</option>}
    {options.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
  </select>;
}

type RankRow = Option & { orders: number; photoUrl?: string | null; teamName?: string; color?: string; contributingMembers?: number };
function Ranking({ title, period, rows, teams }: { title: string; period: string; rows: RankRow[]; teams?: boolean }) {
  return <section className={`card rise p-5 ${teams ? "mt-4" : ""}`} aria-label={title}>
    <div className="flex flex-wrap items-baseline justify-between gap-x-3">
      <div>
        <div className="label-mono">Ranking · {period}</div>
        <h2 className="mb-4 mt-1 font-display text-[17px] font-semibold">{title}</h2>
      </div>
      {teams && <p className="mb-4 text-[11.5px] text-ink-3">Vendas em fornecimento da equipa (membros + chefe)</p>}
    </div>
    {!rows.length ? <div className="text-[13px] text-ink-3">Sem vendas em fornecimento para este período.</div> : (
      <ol className={`grid gap-x-8 gap-y-3.5 ${teams ? "md:grid-cols-2" : ""}`}>
        {rows.map((row, i) => (
          <li key={row.id} className="flex items-center gap-3">
            <span className="num w-4 text-[11px] text-ink-3">{i + 1}</span>
            <Avatar name={row.name} size={teams ? 32 : 28} color={i === 0 ? "var(--volt)" : "var(--ink-2)"} src={row.photoUrl} />
            <div className="min-w-0 flex-1">
              <div className="flex justify-between gap-2 text-[13px]">
                <span className="truncate">{row.name}</span><span className="num text-ink-2">{row.orders}</span>
              </div>
              {row.teamName && <div className="flex items-center gap-1.5 text-[11px] text-ink-3">
                <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: row.color }} />
                <span className="truncate">{row.teamName}{row.contributingMembers != null && ` · ${row.contributingMembers} ${row.contributingMembers === 1 ? "membro" : "membros"} com vendas em fornecimento`}</span>
              </div>}
              <div className="mt-1.5"><Progress value={row.orders / rows[0].orders} color={i === 0 ? "var(--volt)" : "#4a524b"} /></div>
            </div>
          </li>
        ))}
      </ol>
    )}
  </section>;
}

function TargetEditor({ area, month, current, onClose }: { area: SupplierArea; month: string; current: number | null; onClose: () => void }) {
  const setTarget = useSetSupplierTarget();
  const [value, setValue] = useState(current?.toString() ?? "");
  return <Modal open onClose={onClose} title="Editar meta mensal">
    <form className="space-y-4" onSubmit={async (e) => {
      e.preventDefault();
      try {
        await setTarget.mutateAsync({ areaId: area.id, supplier: area.supplier, month, target: Number(value) });
        onClose();
      } catch { /* O erro da mutação é mostrado no formulário. */ }
    }}>
      <p className="text-sm text-ink-2">{area.supplier} · {monthLabel(month)}. Indique 0 para remover a meta.</p>
      <Field label="Vendas em fornecimento">
        <input aria-label="Vendas em fornecimento" className="input" type="number" min={0} max={1000000} step={1} required value={value} onChange={(e) => setValue(e.target.value)} />
      </Field>
      <SubmitRow pending={setTarget.isPending} error={setTarget.isError ? errMsg(setTarget.error) : null} onCancel={onClose} />
    </form>
  </Modal>;
}

function CommercialOverview({ area, config }: { area: SupplierArea; config: Workspace }) {
  const kind = companyKind(config, area.supplier);
  const isTelecom = kind === "operador";
  const [selectedTelecom, setTelecom] = useState("");
  const telecom = config.telecomServices.some((s) => s.id === selectedTelecom) ? selectedTelecom : "";
  const me = useMe().data;
  const [month, setMonth] = useState(thisMonth);
  const [sellerId, setSeller] = useState<number | null>(null);
  const [teamId, setTeam] = useState<number | null>(null);
  const [services, setServices] = useState(SERVICE_LABELS);
  const [interval, setInterval] = useState<Interval>("6");
  const [newSale, setNewSale] = useState(false);
  const [targetEdit, setTargetEdit] = useState<{ month: string; current: number | null } | null>(null);
  const query = useSupplierPanel({ areaId: area.id, month, sellerId, teamId, services: isTelecom ? (telecom ? [telecom] : undefined) : services, months: Number(interval) as 0 | 3 | 6 | 12 });
  // Não mostrar resultados em cache da associação anterior.
  const data = !query.isError && query.data?.supplier === area.supplier && query.data.kind === kind ? query.data : undefined;
  // Manter as opções enquanto os novos resultados estão a carregar.
  const [rememberedOptions, setRememberedOptions] = useState<{ sellerOptions: Option[]; teamOptions: Option[]; historicalServices: string[] } | null>(null);
  if (data && (rememberedOptions?.sellerOptions !== data.sellerOptions || rememberedOptions?.teamOptions !== data.teamOptions)) {
    setRememberedOptions({ sellerOptions: data.sellerOptions, teamOptions: data.teamOptions, historicalServices: data.historicalServices });
  }
  const options = telecomOptions(config).filter((s) => s.operators.includes(area.supplier) || rememberedOptions?.historicalServices.includes(s.id) || s.id === telecom);
  const hour = new Date().getHours();
  const greet = hour < 12 ? "Bom dia" : hour < 20 ? "Boa tarde" : "Boa noite";
  const first = me?.name.trim().split(/\s+/)[0];
  const canSell = me?.permissions.vendas?.edit === true;
  const canEditTarget = me?.role === "admin" && me.permissions.metas?.edit === true;
  const period = month ? monthLabel(month) : "Histórico";
  const intervalLabel = interval === "0" ? "Todo o histórico" : `${interval} meses`;
  const partial = !!sellerId || !!teamId || (isTelecom ? !!telecom : services.length < SERVICE_LABELS.length) || me?.role === "vendedor" || me?.role === "chefe";

  return (
    <>
      <PageHeader title={`${greet}${first ? `, ${first}` : ""}`} eyebrow={period} subtitle={`${area.label} · ${companyKindLabel(kind)}: ${area.supplier}`}>
        {isTelecom ? <TelecomServiceFilter options={options} value={telecom} onChange={setTelecom} /> : <ServiceFilter value={services} onChange={setServices} />}
        <ScopeFilter label="Chefe de equipa" all="Todos os chefes de equipa" options={(!query.isError && rememberedOptions?.teamOptions) || []} value={teamId} onChange={setTeam} />
        <ScopeFilter label="Funcionário" all="Todos os funcionários" options={(!query.isError && rememberedOptions?.sellerOptions) || []} value={sellerId} onChange={setSeller} />
        <div className="max-w-full [&>div]:flex-wrap"><MonthYearFilter value={month} onChange={setMonth} allowAll /></div>
        {canSell && <button className="btn btn-primary" type="button" onClick={() => setNewSale(true)}><ShoppingCart size={15} /> Nova venda</button>}
      </PageHeader>
      {!data ? (
        query.isFetching || query.isPending ? <PanelMessage>A carregar os indicadores…</PanelMessage>
          : <div role="alert" className="card flex flex-wrap items-center gap-4 p-5 text-sm text-ink-2">
            {me?.role === "vendedor" && !me.employeeId ? "A sua conta ainda não está associada a um vendedor." : "Não foi possível carregar os indicadores desta empresa."}
            <button type="button" className="btn" onClick={() => void query.refetch()}>Tentar novamente</button>
          </div>
      ) : (
        <>
          <section className="grid min-w-0 grid-cols-2 gap-4 xl:grid-cols-4 [&>*]:min-w-0" aria-label="Indicadores comerciais">
            <Stat label={`Em Fornecimento · ${period}`} value={data.supplied} accent="var(--volt)" icon={<Zap size={16} />} sub={month ? <MonthDelta current={data.monthSupplied} previous={data.previousSupplied} /> : "Todos os meses registados"} />
            <Stat delay={40} label="Meta do mês" value={data.target ? fmtPct(data.monthSupplied / data.target) : "—"} icon={<Target size={16} />} sub={
              <div className="space-y-2">
                <Progress value={data.target ? data.monthSupplied / data.target : 0} />
                <div>{data.target ? `${data.monthSupplied} de ${data.target} vendas` : "Sem meta definida"}{!month && ` · ${monthLabel(data.month)}`}</div>
                {partial && data.target && <div>Progresso das vendas visíveis</div>}
                {canEditTarget && <button type="button" className="text-left font-medium text-volt hover:underline" onClick={() => setTargetEdit({ month: data.month, current: data.target })}>Editar meta</button>}
              </div>
            } />
            <Stat delay={80} label={`Vendas registadas (${month ? "mês" : "histórico"})`} value={data.registered} icon={<Receipt size={16} />} sub="Todos os estados" />
            <Stat delay={120} label={`Em Fornecimento (${interval === "0" ? "histórico" : intervalLabel})`} value={data.intervalSupplied} icon={<ShoppingCart size={16} />} sub={`até ${monthLabel(data.month)}`} />
          </section>

          <div className="mt-4 grid min-w-0 gap-4 xl:grid-cols-[1.7fr_1fr] [&>*]:min-w-0">
            <section className="card rise p-5" aria-label="Evolução das vendas em fornecimento">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="label-mono">Vendas em fornecimento</div>
                  <h2 className="mt-1 font-display text-[17px] font-semibold">{intervalLabel} até {monthLabel(data.month)}</h2>
                </div>
                <div className="flex w-full flex-wrap items-center gap-3 sm:w-auto">
                  <Tabs value={interval} onChange={setInterval} items={[...intervals]} />
                  <div className="num text-[20px] font-semibold text-volt">{data.intervalSupplied}</div>
                </div>
              </div>
              <TrendChart data={data.byMonth} dataKey="orders" money={false} height={250} />
            </section>
            <Ranking title="Vendedores" period={period} rows={data.bySeller.slice(0, 6)} />
          </div>
          <Ranking title="Chefes de equipa" period={period} rows={data.byTeam} teams />

          <section className="card rise mt-4 p-5" aria-label="Vendas por estado">
            <div className="label-mono">{month ? "Relatório do mês" : "Relatório histórico"}</div>
            <h2 className="mb-4 mt-1 font-display text-[17px] font-semibold">Vendas por estado · {period}</h2>
            {data.byStatus.length ? <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
              {data.byStatus.map(({ status, count }) => (
                <li key={status} className="flex items-center justify-between gap-2 rounded-[10px] border border-line px-3 py-2.5 text-[13px]">
                  <span className="flex items-center gap-2">
                    <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: SALE_STATUS[status]?.color ?? "var(--ink-3)" }} />
                    {SALE_STATUS[status]?.label ?? status}
                  </span>
                  <span className="num font-semibold">{count}</span>
                </li>
              ))}
            </ul> : <div className="text-[13px] text-ink-3">Sem vendas registadas para este período.</div>}
          </section>
        </>
      )}
      {newSale && canSell && <Modal open title="Nova venda" onClose={() => setNewSale(false)}>
        <SaleForm area={area} isAdmin={me?.role === "admin"} onClose={() => setNewSale(false)} />
      </Modal>}
      {targetEdit && canEditTarget && <TargetEditor area={area} month={targetEdit.month} current={targetEdit.current} onClose={() => setTargetEdit(null)} />}
    </>
  );
}

export default function SupplierPanel({ areaId }: { areaId: string }) {
  const me = useMe();
  const workspace = useWorkspace();
  const config = !workspace.isError ? workspace.data?.config : undefined;
  const area = config ? supplierPanelArea(config, areaId) : undefined;
  const canView = canViewSupplierPanel(me.data?.permissions);
  if (area && config && canView) return <CommercialOverview key={`${area.id}:${area.supplier}:${companyKind(config, area.supplier)}`} area={area} config={config} />;

  return (
    <>
      <PageHeader title="Painel geral" />
      <PanelMessage>{!canView ? "Não tem acesso ao painel desta subárea."
        : workspace.isPending ? "A carregar a subárea…"
        : workspace.isError ? "Não foi possível carregar a configuração das subáreas."
        : "O painel desta subárea não está disponível."}</PanelMessage>
    </>
  );
}
