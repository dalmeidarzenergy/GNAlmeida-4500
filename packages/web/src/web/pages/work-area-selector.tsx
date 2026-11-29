import { ArrowLeft, ArrowRight, LayoutDashboard, LayoutGrid, ShoppingCart, SlidersHorizontal } from "lucide-react";
import { Link, useSearch } from "wouter";
import { SETTINGS_PATH, type WorkspaceArea } from "../../api/shared/workspace-config";
import { PANEL_PATH, areaFirstLink, areaLink, areaStyle, canView } from "../lib/work-areas";
import { useMe } from "../queries/me";
import { useWorkspaceConfig } from "../queries/workspace";

export default function WorkAreaSelector() {
  const me = useMe();
  const config = useWorkspaceConfig();
  const permissions = me.data?.permissions;
  const admin = me.data?.role === "admin";
  const requested = new URLSearchParams(useSearch()).get("area");
  const parent = config.areas.find((a) => a.id === requested && a.parentId === null);
  const ownLink = parent && areaFirstLink(config, parent, permissions);
  const childrenOf = (id: string) => config.areas.filter((a) => a.parentId === id);
  const destination = (area: WorkspaceArea) => {
    if ((area.id === "definicoes" && admin) || childrenOf(area.id).some((a) => areaFirstLink(config, a, permissions))) return areaLink("/", area.id);
    return areaFirstLink(config, area, permissions);
  };
  const areas = config.areas.filter((a) => a.parentId === (parent?.id ?? null));

  return (
    <section aria-labelledby="work-area-heading" className="mx-auto max-w-[1120px] sm:pt-3">
      <div className="grid-bg relative isolate mb-5 overflow-hidden rounded-[14px] border border-line bg-surface px-5 py-8 sm:px-9 sm:py-11">
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_top_right,var(--volt)_0%,transparent_65%)] opacity-[0.10]" />
        <p className="label-mono mb-3 !text-volt">{parent ? "Subáreas" : "Áreas de trabalho"}</p>
        <h1 id="work-area-heading" className="text-3xl font-bold tracking-tight sm:text-[3.25rem] sm:leading-tight">{parent?.label ?? "Onde vamos trabalhar?"}</h1>
        <p className="mt-3 max-w-lg text-ink-2">{parent ? "Abra uma subárea ou os menus da área principal." : "Escolha uma área para abrir as páginas a que tem acesso."}</p>
        <div className="mt-5 flex flex-wrap gap-2">
          {parent ? <Link to="/" className="btn"><ArrowLeft size={16} /> Áreas de trabalho</Link> : canView("painel", permissions) && <Link to={PANEL_PATH} className="btn"><LayoutDashboard size={16} /> Painel geral</Link>}
          {ownLink && <Link to={ownLink} className="btn"><LayoutGrid size={16} /> Menus de {parent?.label}</Link>}
          {canView("vendas", permissions) && <Link to="/vendas" className="btn"><ShoppingCart size={16} /> Todas as vendas</Link>}
          {parent?.id === "definicoes" && admin && <Link to={SETTINGS_PATH} className="btn btn-primary"><SlidersHorizontal size={16} /> Áreas e tipos de venda</Link>}
        </div>
      </div>
      {me.isError && !permissions && <div role="alert" className="card mb-4 flex items-center justify-between gap-3 px-4 py-3">Não foi possível carregar as permissões. <button className="btn" onClick={() => void me.refetch()}>Tentar novamente</button></div>}
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 sm:gap-4">
        {areas.map((area) => {
          const to = destination(area);
          const style = areaStyle(area.id);
          const Icon = style?.icon ?? (area.supplier ? ShoppingCart : LayoutGrid);
          const description = area.supplier ? `Vendas de ${area.supplier}` : style && "description" in style ? style.description : undefined;
          const cardClass = "card flex h-full min-h-[114px] w-full items-start gap-3 px-4 py-4 text-left sm:min-h-[142px] sm:gap-4 sm:px-5 sm:py-6";
          const contents = <><span className={`flex size-10 shrink-0 items-center justify-center rounded-[10px] border ${to ? "border-volt/25 bg-volt/10 text-volt" : "border-line bg-surface-2 text-ink-2"}`}><Icon size={19} aria-hidden="true" /></span><span className="flex-1"><span className="block font-display text-[15px] font-semibold leading-snug sm:text-[16px]">{area.label}</span>{to ? description && <span className="mt-1.5 block text-[12px] text-ink-2">{description}</span> : <span className="mt-2 inline-block rounded-full border border-line bg-surface-2 px-2.5 py-0.5 text-[11px]">{Object.values(config.menus).some((ids) => ids.includes(area.id)) || childrenOf(area.id).length ? "Sem acesso" : "Em breve"}</span>}</span></>;
          return <li key={area.id}>{to ? <Link to={to} className={`${cardClass} hover:border-volt/60 hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-volt`}>{contents}<ArrowRight size={16} aria-hidden="true" className="mt-1 shrink-0 text-volt" /></Link> : <button type="button" disabled className={`${cardClass} cursor-not-allowed bg-surface/55 text-ink-2`}>{contents}</button>}</li>;
        })}
      </ul>
    </section>
  );
}
