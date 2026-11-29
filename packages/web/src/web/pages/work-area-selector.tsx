import { ArrowRight, LayoutDashboard } from "lucide-react";
import { Link } from "wouter";
import { AREAS, PANEL_PATH, areaDestination, canView } from "../lib/work-areas";
import { useMe } from "../queries/me";

export default function WorkAreaSelector() {
  const me = useMe();
  const permissions = me.data?.permissions;

  return (
    <section aria-labelledby="work-area-heading" className="mx-auto max-w-[1120px] sm:pt-3">
      <div className="grid-bg relative isolate mb-5 overflow-hidden rounded-[14px] border border-line bg-surface px-5 py-8 sm:px-9 sm:py-11">
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_top_right,var(--volt)_0%,transparent_65%)] opacity-[0.10]" />
        <p className="label-mono mb-3 !text-volt">Áreas de trabalho</p>
        <h1 id="work-area-heading" className="text-3xl font-bold tracking-tight sm:text-[3.25rem] sm:leading-tight">Onde vamos trabalhar?</h1>
        <p className="mt-3 max-w-lg text-ink-2">Escolha uma área para abrir as páginas a que tem acesso.</p>
        {canView("painel", permissions) && (
          <Link to={PANEL_PATH} className="btn mt-5 w-fit focus-visible:outline-2 focus-visible:outline-volt">
            <LayoutDashboard size={16} aria-hidden="true" /> Painel geral
          </Link>
        )}
      </div>
      {me.isError && !permissions && (
        <div role="alert" className="card mb-4 flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <span>Não foi possível carregar as permissões da sua conta.</span>
          <button type="button" className="btn" onClick={() => void me.refetch()} disabled={me.isFetching}>
            {me.isFetching ? "A tentar…" : "Tentar novamente"}
          </button>
        </div>
      )}
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 sm:gap-4">
        {AREAS.map((area) => {
          const to = areaDestination(area, permissions);
          const Icon = area.icon;
          const status = "first" in area ? (permissions ? "Sem acesso" : "Indisponível") : "Em breve";
          const cardClass = "card flex h-full min-h-[114px] w-full items-start gap-3 px-4 py-4 text-left sm:min-h-[142px] sm:gap-4 sm:px-5 sm:py-6";
          const iconClass = `flex size-10 shrink-0 items-center justify-center rounded-[10px] border ${to ? "border-volt/25 bg-volt/10 text-volt" : "border-line bg-surface-2 text-ink-2"}`;
          return (
            <li key={area.id}>
              {to && "description" in area ? (
                <Link to={to} className={`${cardClass} group transition-colors hover:border-volt/60 hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-volt`}>
                  <span className={iconClass}><Icon size={19} aria-hidden="true" /></span>
                  <span className="flex-1">
                    <span className="block font-display text-[15px] font-semibold leading-snug sm:text-[16px]">{area.label}</span>
                    <span className="mt-1.5 block text-[12px] leading-relaxed text-ink-2">{area.description}</span>
                  </span>
                  <ArrowRight size={16} aria-hidden="true" className="mt-1 shrink-0 text-volt transition-transform motion-safe:group-hover:translate-x-0.5" />
                </Link>
              ) : (
                <button type="button" disabled className={`${cardClass} cursor-not-allowed bg-surface/55 text-ink-2`}>
                  <span className={iconClass}><Icon size={19} aria-hidden="true" /></span>
                  <span>
                    <span className="block font-display text-[15px] font-semibold leading-snug sm:text-[16px]">{area.label}</span>
                    <span className="mt-2 inline-block rounded-full border border-line bg-surface-2 px-2.5 py-0.5 text-[11px]">{status}</span>
                  </span>
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
