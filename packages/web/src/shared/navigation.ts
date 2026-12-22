import { EXTERNAL_OPERATORS, OPERATOR_LABELS, employeePath } from "./operators";
import { COMMERCIAL_AREAS, COMMERCIAL_TABS, commercialPath, isCommercialPath, type CommercialBrand, type CommercialTab } from "./commercial-areas";
import type { ModuleKey, Permissions } from "../api/permissions";

export type NavItem = {
  to: string;
  label: string;
  icon?: string;
  /** Omitir para gerar uma chave própria; manter a chave se o endereço mudar. */
  key?: ModuleKey;
  aliases?: readonly string[];
  viewOnly?: true;
  tabOnly?: true;
  defaultView?: "all";
};

export type NavGroup = {
  group: string;
  icon?: string;
  items: readonly NavItem[];
  groups?: readonly NavGroup[];
  standalone?: true;
  landing?: string;
};

export const TELECOM_SECTION = "Telecomunicações";

function commercialGroup(brand: CommercialBrand): NavGroup {
  const { label } = COMMERCIAL_AREAS[brand];
  const item = (tab: CommercialTab): NavItem => ({
    to: commercialPath(brand, tab),
    label: tab === "painel" ? `Painel ${label}` : COMMERCIAL_TABS[tab].label,
    icon: COMMERCIAL_TABS[tab].icon,
    viewOnly: tab === "clientes" || tab === "vendas" ? undefined : true,
  });
  return {
    group: label, icon: brand === "prosegur" ? "ShieldCheck" : "Smartphone", items: [item("painel")],
    groups: [
      { group: "Vendas", icon: "ShoppingCart", items: [item("clientes"), item("vendas")] },
      { group: "Análise", icon: "PieChart", items: [item("relatorios"), item("evolucao"), item("comparativo"), item("filtragem")] },
    ],
  };
}

const iberdrolaGroups: readonly NavGroup[] = [
  {
    group: "Vendas",
    icon: "ShoppingCart",
    items: [
      { to: "/clientes", key: "clientes", label: "Clientes", icon: "Contact" },
      { to: "/clientes-a-tratar", key: "clientes-a-tratar", label: "Clientes a ser tratados", icon: "UserSearch" },
      { to: "/reports-venda", key: "clientes-a-tratar", label: "Reports à venda", icon: "ClipboardList" },
      { to: "/vendas", aliases: ["/venda"], key: "vendas", label: "Vendas", icon: "ShoppingCart" },
      { to: "/vendas-criticas", key: "vendas-criticas", label: "Vendas Críticas", icon: "Timer" },
      { to: "/estado-vtv", key: "estado-vtv", label: "Estado VTV", icon: "ShieldAlert" },
      { to: "/w2l", key: "w2l", label: "W2L", icon: "ClipboardList" },
      { to: "/metas", key: "metas", label: "Metas", icon: "Target" },
    ],
  },
  {
    group: "Apoio Comercial",
    icon: "Headset",
    items: [
      { to: "/campanhas", key: "campanhas", label: "Campanhas", icon: "Megaphone" },
      { to: "/simulador-res-neg", key: "simulador-iberdrola", label: "Simulador RES/NEG", icon: "Calculator" },
      { to: "/simulador-medem", key: "simulador-medem", label: "Simulador Medem", icon: "Ruler" },
      { to: "/simulador-potencia", key: "simulador-potencia", label: "Simulador de Potência", icon: "Zap" },
      { to: "/completar-iban", key: "completar-iban", label: "Completar IBAN", icon: "CreditCard" },
    ],
  },
  {
    group: "Propostas",
    icon: "FileCheck",
    items: [
      { to: "/propostas", key: "propostas", label: "Propostas", icon: "FileCheck" },
    ],
  },
  {
    group: "Análise",
    icon: "PieChart",
    items: [
      { to: "/relatorios", key: "relatorios", label: "Relatórios", icon: "BarChart3" },
      { to: "/evolucao", key: "evolucao", label: "Evolução", icon: "TrendingUp" },
      { to: "/comparativo", key: "comparativo", label: "Comparativo", icon: "Scale" },
      { to: "/medem", key: "medem", label: "Análise MEDEM", icon: "Gauge" },
      { to: "/filtragem", key: "filtragem", label: "Filtragem", icon: "SlidersHorizontal" },
    ],
  },
];

export const GOLD_ROOT = "/energia/gold-energy";
export const goldPath = (path: string) => path === "/" ? GOLD_ROOT : `${GOLD_ROOT}${path}`;
export const goldModule = (path: string): ModuleKey => `page:${GOLD_ROOT}${path === "/" ? "" : path}`;
export const isGoldPath = (path: string) => path === GOLD_ROOT || path.startsWith(`${GOLD_ROOT}/`);

const goldTabs = new Set(["/clientes", "/vendas", "/relatorios", "/evolucao", "/comparativo", "/filtragem"]);
const goldGroups = iberdrolaGroups.filter(({ group }) => group === "Vendas" || group === "Análise").map((group) => ({
  ...group,
  items: group.items.filter(({ to }) => goldTabs.has(to)).map(({ to, aliases, ...item }): NavItem => ({
    ...item,
    to: goldPath(to),
    key: goldModule(to),
    aliases: aliases?.map(goldPath),
    viewOnly: group.group === "Análise" ? true : undefined,
  })),
}));

export const isGoldMirrorPath = (path: string) => goldGroups.some(({ items }) =>
  items.some((item) => isNavItemActive(item, goldPath(path))),
);

/** Titulo de cada grupo do menu, com o icone que o representa e que aparece
 * sozinho no rail recolhido. Os grupos standalone sao links diretos. */
export const NAV: readonly NavGroup[] = [
  { group: "Painel", icon: "LayoutDashboard", standalone: true, items: [{ to: "/", key: "painel", label: "Painel", icon: "LayoutDashboard" }] },
  { group: "Agenda", icon: "Calendar", standalone: true, items: [{ to: "/agenda", key: "agenda", label: "Agenda", icon: "Calendar" }] },
  {
    group: "Energia",
    icon: "Zap",
    items: [],
    groups: [
      { group: "Iberdrola", landing: "/energia/iberdrola", icon: "Plug", items: [], groups: iberdrolaGroups },
      { group: "Gold Energy", icon: "Plug", items: [{ to: GOLD_ROOT, label: "Painel Gold Energy", icon: "LayoutDashboard", viewOnly: true }], groups: goldGroups },
    ],
  },
  { group: TELECOM_SECTION, icon: "RadioTower", items: [], groups: [commercialGroup("meo"), commercialGroup("nos"), commercialGroup("vodafone")] },
  { group: "Segurança", landing: "/seguranca", icon: "ShieldCheck", items: [], groups: [commercialGroup("prosegur")] },
  {
    group: "Gestão Territorial",
    icon: "Map",
    items: [
      { to: "/terreno-d2d", key: "terreno-d2d", label: "Terreno D2D", icon: "MapPin" },
      { to: "/historico-gps", key: "terreno-d2d", label: "Histórico GPS", icon: "Route" },
      { to: "/gestao-territorios", key: "gestao-territorios", label: "Gestão de Territórios", icon: "Map" },
    ],
  },
  {
    group: "GESTÃO DE EMPRESA",
    icon: "Landmark",
    items: [
      { to: "/empresa", key: "empresa", label: "Gestão de Empresa", icon: "Landmark" },
      { to: "/centro-custos", key: "empresa", label: "Centro de Custos", icon: "Wallet" },
      { to: "/frota", key: "frota", label: "Frota", icon: "CarFront" },
      { to: "/plano-mensal", key: "plano-mensal", label: "Plano Mensal", icon: "Calculator" },
      { to: "/necessidades", key: "necessidades", label: "Necessidades", icon: "Target" },
    ],
    groups: [
      {
        group: "Recursos Humanos",
        icon: "Briefcase",
        items: [
          { to: "/funcionarios", key: "funcionarios", label: "Funcionários", icon: "Users" },
          ...EXTERNAL_OPERATORS.map((operator) => ({ to: employeePath(operator), label: `Funcionários · ${OPERATOR_LABELS[operator]}`, icon: "Users", tabOnly: true as const })),
          { to: "/departamentos", key: "departamentos", label: "Departamentos e cargos", icon: "Building2" },
          { to: "/equipas", key: "equipas", label: "Equipas", icon: "UsersRound" },
          { to: "/ausencias", key: "ausencias", label: "Férias e ausências", icon: "CalendarDays" },
          { to: "/recrutamento", key: "recrutamento", label: "Recrutamento", icon: "UserSearch" },
          { to: "/tabelas-comissionais", key: "tabelas-comissionais", label: "Tabelas Comissionais", icon: "Table" },
        ],
      },
      {
        group: "Pagamentos",
        icon: "Banknote",
        items: [
          { to: "/pagamentos", key: "pagamentos", label: "Previsão de Pagamentos", icon: "Wallet" },
          { to: "/auto-iberdrola", key: "auto-iberdrola", label: "Auto Iberdrola", icon: "FileSpreadsheet" },
          { to: "/autos", key: "auto-iberdrola", label: "Autos", icon: "FileText" },
          { to: "/adiantamentos", key: "adiantamentos", label: "Adiantamentos", icon: "HandCoins" },
          { to: "/regras", key: "regras", label: "Regras", icon: "Scale" },
          { to: "/incentivos", key: "incentivos", label: "Incentivos", icon: "Sparkles" },
        ],
      },
    ],
  },
  {
    group: "Definições",
    icon: "Settings",
    items: [
      { to: "/comercializadores", key: "comercializadores", label: "Comercializadores", icon: "Plug" },
      { to: "/catalogo-simulador", key: "catalogo-simulador", label: "Catálogo do simulador", icon: "SlidersHorizontal" },
      { to: "/assinaturas", key: "assinaturas", label: "Assinaturas", icon: "PenLine" },
      { to: "/utilizadores", key: "utilizadores", label: "Utilizadores", icon: "ShieldCheck" },
    ],
  },
];

export function* navItems(groups: readonly NavGroup[] = NAV): Generator<NavItem> {
  for (const group of groups) {
    yield* group.items;
    if (group.groups) yield* navItems(group.groups);
  }
}

export function permissionKey(item: NavItem): ModuleKey {
  if (item.key) return item.key;
  if (!item.to.startsWith("/")) throw new Error(`Endereço de navegação inválido: ${item.to}`);
  return `page:${item.to as `/${string}`}`;
}

export function isNavItemActive(item: NavItem, path: string) {
  if (item.to === GOLD_ROOT || isCommercialPath(item.to)) return path === item.to;
  return [item.to, ...(item.aliases ?? [])].some((to) => matchesPath(to, path));
}

function matchesPath(to: string, path: string) {
  return to === path || (to !== "/" && path.startsWith(`${to}/`));
}

const routes = [...navItems()].flatMap((item) => [item.to, ...(item.aliases ?? [])].map((to) => ({ to, item })))
  .sort((a, b) => b.to.length - a.to.length);

function* navLandings(groups: readonly NavGroup[]): Generator<NavGroup> {
  for (const group of groups) {
    if (group.landing) yield group;
    if (group.groups) yield* navLandings(group.groups);
  }
}
const landings = [...navLandings(NAV)];

export function canAccess(path: string, permissions: Permissions) {
  const normalized = path.replace(/\/+$/, "") || "/";
  const route = routes.find(({ to }) => to === GOLD_ROOT || isCommercialPath(to) ? normalized === to : matchesPath(to, normalized));
  if (route) return permissions[permissionKey(route.item)]?.view === true;
  const landing = landings.find((group) => group.landing === normalized);
  if (landing) return [...navItems([landing])].some((item) => permissions[permissionKey(item)]?.view === true);
  if (normalized.startsWith(`${GOLD_ROOT}/`) || isCommercialPath(normalized)) return false;
  // A rota de fallback apresenta o Painel.
  return permissions.painel?.view === true;
}

export function firstAccessiblePage(permissions: Permissions) {
  return [...navItems()].find((item) => permissions[permissionKey(item)]?.view === true)?.to;
}
