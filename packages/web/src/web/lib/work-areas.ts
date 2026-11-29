import type { LucideIcon } from "lucide-react";
import {
  Banknote, BarChart3, Briefcase, Building2, Calculator, Calendar, CalendarDays, CarFront, ClipboardList, Contact, CreditCard, FileCheck, FileSpreadsheet, FileText, Gauge, HandCoins, Headset, Landmark, LayoutGrid, Map, MapPin, Megaphone, PenLine, PieChart, Plug, Radio, Route, Ruler, Scale, Settings, ShieldAlert, ShieldCheck, ShoppingCart, SlidersHorizontal, Sparkles, Table, Target, Timer, TrendingUp, UserSearch, Users, UsersRound, Wallet, Zap,
} from "lucide-react";
import type { ModuleKey, Permissions } from "../../api/permissions";
import { SETTINGS_PATH, supplierPanelArea, type Workspace, type WorkspaceArea } from "../../api/shared/workspace-config";

export const AREAS = [
  { id: "energia", label: "Energia", icon: Zap, description: "Vendas, clientes, simuladores e análise comercial.", first: "/vendas" },
  { id: "telecom", label: "Telecomunicações", icon: Radio },
  { id: "rh", label: "Recursos Humanos", icon: Briefcase, description: "Funcionários, equipas, ausências e recrutamento.", first: "/funcionarios" },
  { id: "territorio", label: "Gestão de Território", icon: Map, description: "Concelhos, trabalho de terreno e histórico GPS.", first: "/gestao-territorios" },
  { id: "financeira", label: "Financeira", icon: Banknote, description: "Pagamentos, autos, adiantamentos e incentivos.", first: "/pagamentos" },
  { id: "empresa", label: "Gestão de Empresa", icon: Landmark, description: "Empresa, centros de custos, frota e plano mensal.", first: "/empresa" },
  { id: "definicoes", label: "Definições", icon: Settings, description: "Utilizadores, assinaturas e catálogos.", first: "/utilizadores" },
] as const;

type Area = (typeof AREAS)[number];
type AreaId = Area["id"];
export const PANEL_PATH = "/painel";

type NavItem = { to: string; key: ModuleKey; label: string; icon: LucideIcon };
type NavGroup = { area: AreaId; group: string; icon: LucideIcon; items: NavItem[] };

const NAV: NavGroup[] = [
  {
    area: "rh",
    group: "Recursos Humanos",
    icon: Briefcase,
    items: [
      { to: "/funcionarios", key: "funcionarios", label: "Funcionários", icon: Users },
      { to: "/departamentos", key: "departamentos", label: "Departamentos e cargos", icon: Building2 },
      { to: "/equipas", key: "equipas", label: "Equipas", icon: UsersRound },
      { to: "/ausencias", key: "ausencias", label: "Férias e ausências", icon: CalendarDays },
      { to: "/recrutamento", key: "recrutamento", label: "Recrutamento", icon: UserSearch },
      { to: "/tabelas-comissionais", key: "tabelas-comissionais", label: "Tabelas Comissionais", icon: Table },
    ],
  },
  {
    area: "energia",
    group: "Vendas",
    icon: ShoppingCart,
    items: [
      { to: "/clientes", key: "clientes", label: "Clientes", icon: Contact },
      { to: "/clientes-a-tratar", key: "clientes-a-tratar", label: "Clientes a ser tratados", icon: UserSearch },
      { to: "/reports-venda", key: "clientes-a-tratar", label: "Reports à venda", icon: ClipboardList },
      { to: "/vendas", key: "vendas", label: "Vendas", icon: ShoppingCart },
      { to: "/vendas-criticas", key: "vendas-criticas", label: "Vendas Críticas", icon: Timer },
      { to: "/estado-vtv", key: "estado-vtv", label: "Estado VTV", icon: ShieldAlert },
      { to: "/w2l", key: "w2l", label: "W2L", icon: ClipboardList },
      { to: "/metas", key: "metas", label: "Metas", icon: Target },
    ],
  },
  {
    area: "territorio",
    group: "Gestão de Território",
    icon: Map,
    items: [
      { to: "/terreno-d2d", key: "terreno-d2d", label: "Terreno D2D", icon: MapPin },
      { to: "/historico-gps", key: "terreno-d2d", label: "Histórico GPS", icon: Route },
      { to: "/gestao-territorios", key: "gestao-territorios", label: "Gestão de Territórios", icon: Map },
    ],
  },
  {
    area: "energia",
    group: "Apoio Comercial",
    icon: Headset,
    items: [
      { to: "/agenda", key: "agenda", label: "Agenda", icon: Calendar },
      { to: "/campanhas", key: "campanhas", label: "Campanhas", icon: Megaphone },
      { to: "/simulador-res-neg", key: "simulador-iberdrola", label: "Simulador RES/NEG", icon: Calculator },
      { to: "/simulador-medem", key: "simulador-medem", label: "Simulador Medem", icon: Ruler },
      { to: "/simulador-potencia", key: "simulador-potencia", label: "Simulador de Potência", icon: Zap },
      { to: "/completar-iban", key: "completar-iban", label: "Completar IBAN", icon: CreditCard },
    ],
  },
  {
    area: "energia",
    group: "Propostas",
    icon: FileCheck,
    items: [
      { to: "/propostas", key: "propostas", label: "Propostas", icon: FileCheck },
    ],
  },
  {
    area: "financeira",
    group: "Pagamentos",
    icon: Banknote,
    items: [
      { to: "/pagamentos", key: "pagamentos", label: "Previsão de Pagamentos", icon: Wallet },
      { to: "/auto-iberdrola", key: "auto-iberdrola", label: "Auto Iberdrola", icon: FileSpreadsheet },
      { to: "/autos", key: "auto-iberdrola", label: "Autos", icon: FileText },
      { to: "/adiantamentos", key: "adiantamentos", label: "Adiantamentos", icon: HandCoins },
      { to: "/regras", key: "regras", label: "Regras", icon: Scale },
      { to: "/incentivos", key: "incentivos", label: "Incentivos", icon: Sparkles },
    ],
  },
  {
    area: "empresa",
    group: "Gestão de Empresa",
    icon: Landmark,
    items: [
      { to: "/empresa", key: "empresa", label: "Gestão de Empresa", icon: Landmark },
      { to: "/centro-custos", key: "empresa", label: "Centro de Custos", icon: Wallet },
      { to: "/frota", key: "frota", label: "Frota", icon: CarFront },
      { to: "/plano-mensal", key: "plano-mensal", label: "Plano Mensal", icon: Calculator },
    ],
  },
  {
    area: "energia",
    group: "Análise",
    icon: PieChart,
    items: [
      { to: "/relatorios", key: "relatorios", label: "Relatórios", icon: BarChart3 },
      { to: "/evolucao", key: "evolucao", label: "Evolução", icon: TrendingUp },
      { to: "/comparativo", key: "comparativo", label: "Comparativo", icon: Scale },
      { to: "/medem", key: "medem", label: "Análise MEDEM", icon: Gauge },
      { to: "/filtragem", key: "filtragem", label: "Filtragem", icon: SlidersHorizontal },
    ],
  },
  {
    area: "definicoes",
    group: "Definições",
    icon: Settings,
    items: [
      { to: "/comercializadores", key: "comercializadores", label: "Comercializadores", icon: Plug },
      { to: "/catalogo-simulador", key: "catalogo-simulador", label: "Catálogo do simulador", icon: SlidersHorizontal },
      { to: "/assinaturas", key: "assinaturas", label: "Assinaturas", icon: PenLine },
      { to: "/utilizadores", key: "utilizadores", label: "Utilizadores", icon: ShieldCheck },
    ],
  },
];

export function canView(key: ModuleKey, permissions?: Permissions) {
  return permissions?.[key]?.view === true;
}

export function groupsForArea(area: AreaId, permissions?: Permissions) {
  return NAV.filter((group) => group.area === area)
    .map((group) => ({ ...group, items: group.items.filter((item) => canView(item.key, permissions)) }))
    .filter((group) => group.items.length > 0);
}

export function areaDestination(area: Area, permissions?: Permissions) {
  const items = groupsForArea(area.id, permissions).flatMap((group) => group.items);
  const preferred = "first" in area ? area.first : undefined;
  return (items.find((item) => item.to === preferred) ?? items[0])?.to;
}

export function navigationForPath(path: string) {
  // Os detalhes da venda e a importação pertencem ao mesmo módulo da lista.
  const target = /^\/venda\//.test(path) ? "/vendas" : path.replace(/\/$/, "");
  for (const group of NAV) {
    const item = group.items.find(({ to }) => target === to || target.startsWith(`${to}/`));
    if (item) return { area: group.area, group: group.group, item };
  }
}

export function canAccess(path: string, permissions?: Permissions) {
  if (isPanelPath(path)) return canView("painel", permissions);
  const active = navigationForPath(path);
  return !active || canView(active.item.key, permissions);
}

export const isPanelPath = (path: string) => path === PANEL_PATH || path === `${PANEL_PATH}/`;
export const canViewSupplierPanel = (permissions?: Permissions) => canView("painel", permissions) && canView("vendas", permissions);

/** Query context is only accepted for menus actually assigned to the area. It never grants access. */
export function workspaceNavigation(path: string, search: string, config: Workspace) {
  if (path === SETTINGS_PATH) return { area: config.areas.find((a) => a.id === "definicoes"), item: undefined };
  const requested = new URLSearchParams(search).get("area");
  if (isPanelPath(path)) return { area: supplierPanelArea(config, requested), item: undefined };
  const nav = navigationForPath(path);
  const ids = nav ? config.menus[nav.item.to] ?? [] : [];
  const explicit = config.areas.find((a) => a.id === requested && ids.includes(a.id));
  const implicit = ids.map((id) => config.areas.find((a) => a.id === id)).find((a) => a && !a.supplier);
  return { area: explicit ?? implicit ?? (nav?.item.to === "/vendas" ? config.areas.find((a) => a.id === "energia") : undefined), item: nav?.item };
}

export function workspaceGroups(config: Workspace, area: WorkspaceArea, permissions?: Permissions) {
  const existing = AREAS.find((a) => a.id === area.id);
  const moved = NAV.flatMap((g) => g.area === area.id ? [] : g.items.filter((i) => config.menus[i.to]?.includes(area.id) && canView(i.key, permissions)));
  const groups = NAV.filter((g) => g.area === area.id)
    .map((g) => ({ ...g, items: g.items.filter((i) => config.menus[i.to]?.includes(area.id) && canView(i.key, permissions)) }))
    .filter((g) => g.items.length);
  return moved.length ? [...groups, { area: area.id, group: "Outros menus", icon: existing?.icon ?? LayoutGrid, items: moved }] : groups;
}

export const areaLink = (path: string, id: string) => `${path}${path.includes("?") ? "&" : "?"}area=${encodeURIComponent(id)}`;
export const areaStyle = (id: string) => AREAS.find((a) => a.id === id);
export function supplierPanelLink(config: Workspace, area: WorkspaceArea, permissions?: Permissions) {
  if (canViewSupplierPanel(permissions) && supplierPanelArea(config, area.id)) return areaLink(PANEL_PATH, area.id);
}

export function areaFirstLink(config: Workspace, area: WorkspaceArea, permissions?: Permissions) {
  const panel = supplierPanelLink(config, area, permissions);
  if (panel) return panel;
  const items = workspaceGroups(config, area, permissions).flatMap((g) => g.items);
  const style = areaStyle(area.id);
  const preferred = area.supplier ? "/vendas" : style && "first" in style ? style.first : undefined;
  const item = items.find((v) => v.to === preferred) ?? items[0];
  return item ? areaLink(item.to, area.id) : undefined;
}
export function salesContext(search: string, config: Workspace) {
  const requested = new URLSearchParams(search).get("area");
  return config.areas.find((a) => a.id === requested && config.menus["/vendas"]?.includes(a.id));
}
