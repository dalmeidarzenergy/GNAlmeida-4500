import { useState } from "react";
import { Link } from "wouter";
import { ArrowRight, Percent, ShoppingCart, Zap } from "lucide-react";
import { supplierPanelArea, type WorkspaceArea } from "../../api/shared/workspace-config";
import { BarsChart, Donut } from "../components/charts";
import { MonthYearFilter } from "../components/month-year-filter";
import { PageHeader, Stat } from "../components/ui/kit";
import { fmtPct, monthLabel, thisMonth } from "../lib/format";
import { SALE_STATUS } from "../lib/labels";
import { areaLink, canViewSupplierPanel } from "../lib/work-areas";
import { useMe } from "../queries/me";
import { useSupplierPanel } from "../queries/sales";
import { useWorkspace } from "../queries/workspace";

function PanelMessage({ children }: { children: string }) {
  return <div role="status" className="card p-5 text-sm text-ink-2">{children}</div>;
}

function CommercialOverview({ area }: { area: WorkspaceArea & { supplier: string } }) {
  const [month, setMonth] = useState(thisMonth);
  const query = useSupplierPanel(area.id, month);
  // Não mostrar um total em cache do comercializador anterior se a associação mudou.
  const data = !query.isError && query.data?.supplier === area.supplier ? query.data : undefined;
  const states = data?.byStatus.map(({ status, count }) => ({
    name: SALE_STATUS[status]?.label ?? status, value: count, color: SALE_STATUS[status]?.color ?? "var(--ink-3)",
  })) ?? [];

  return (
    <>
      <PageHeader title="Painel geral" eyebrow={area.label} subtitle={`Comercializador: ${area.supplier}`}>
        <div className="[&>div]:flex-wrap"><MonthYearFilter value={month} onChange={setMonth} /></div>
        <Link className="btn" to={areaLink("/vendas", area.id)}>Ver vendas <ArrowRight size={15} aria-hidden="true" /></Link>
      </PageHeader>
      {!data ? (
        query.isFetching || query.isPending ? <PanelMessage>A carregar os indicadores…</PanelMessage>
          : <div role="alert" className="card flex flex-wrap items-center gap-4 p-5 text-sm text-ink-2">
            Não foi possível carregar os indicadores deste comercializador.
            <button type="button" className="btn" onClick={() => void query.refetch()}>Tentar novamente</button>
          </div>
      ) : (
        <>
          <div className="mb-3 label-mono">{monthLabel(month)} · Data da venda</div>
          <section className="grid gap-4 md:grid-cols-3" aria-label="Indicadores do mês">
            <Stat label="Vendas registadas" value={data.total} sub="Todos os estados" icon={<ShoppingCart size={16} />} />
            <Stat label="Em fornecimento" value={data.supplied} sub="Estado atual das vendas do mês" accent="var(--volt)" icon={<Zap size={16} />} delay={40} />
            <Stat label="Taxa em fornecimento" value={data.total ? fmtPct(data.supplied / data.total) : "—"} sub="Das vendas registadas no mês" icon={<Percent size={16} />} delay={80} />
          </section>
          <div className="mt-4 grid gap-4 xl:grid-cols-[1.65fr_1fr] [&>*]:min-w-0">
            <section className="card rise p-5">
              <h2 className="font-display text-[17px] font-semibold">Evolução das vendas</h2>
              <p className="mb-4 mt-1 text-xs text-ink-2">Vendas registadas nos seis meses até {monthLabel(month)}.</p>
              {data.byMonth.some(({ count }) => count > 0)
                ? <BarsChart data={data.byMonth} xKey="month" dataKey="count" money={false} height={250} color="var(--volt)" />
                : <p className="py-8 text-sm text-ink-2">Não há vendas neste período.</p>}
            </section>
            <section className="card rise p-5">
              <h2 className="font-display text-[17px] font-semibold">Vendas por estado</h2>
              <p className="mb-4 mt-1 text-xs text-ink-2">Estado atual das vendas registadas em {monthLabel(month)}.</p>
              {states.length ? (
                <>
                  <Donut data={states} height={180} />
                  <ul className="mt-4 space-y-2">
                    {states.map(({ name, value, color }) => (
                      <li key={name} className="flex items-center gap-2.5 text-[13px]">
                        <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: color }} />
                        <span className="flex-1 text-ink-2">{name}</span><span className="num">{value}</span>
                      </li>
                    ))}
                  </ul>
                </>
              ) : <p className="py-8 text-sm text-ink-2">Não há vendas neste mês.</p>}
            </section>
          </div>
        </>
      )}
    </>
  );
}

export default function SupplierPanel({ areaId }: { areaId: string }) {
  const me = useMe();
  const workspace = useWorkspace();
  const area = workspace.data && !workspace.isError ? supplierPanelArea(workspace.data.config, areaId) : undefined;
  const canView = canViewSupplierPanel(me.data?.permissions);
  if (area && canView) return <CommercialOverview key={area.id} area={area} />;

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
