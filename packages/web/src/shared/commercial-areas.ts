export const COMMERCIAL_AREAS = {
  meo: { root: "/telecomunicacoes/meo", label: "MEO", section: "Telecomunicações" },
  nos: { root: "/telecomunicacoes/nos", label: "NOS", section: "Telecomunicações" },
  vodafone: { root: "/telecomunicacoes/vodafone", label: "Vodafone", section: "Telecomunicações" },
  prosegur: { root: "/seguranca/prosegur", label: "Prosegur", section: "Segurança" },
} as const;

export type CommercialBrand = keyof typeof COMMERCIAL_AREAS;
export const COMMERCIAL_BRANDS = ["meo", "nos", "vodafone", "prosegur"] as const satisfies readonly CommercialBrand[];
export const COMMERCIAL_TABS = {
  painel: { path: "", label: "Painel", icon: "LayoutDashboard" },
  clientes: { path: "/clientes", label: "Clientes", icon: "Contact" },
  vendas: { path: "/vendas", label: "Vendas", icon: "ShoppingCart" },
  relatorios: { path: "/relatorios", label: "Relatórios", icon: "BarChart3" },
  evolucao: { path: "/evolucao", label: "Evolução", icon: "TrendingUp" },
  comparativo: { path: "/comparativo", label: "Comparativo", icon: "Scale" },
  filtragem: { path: "/filtragem", label: "Filtragem", icon: "SlidersHorizontal" },
} as const;
export type CommercialTab = keyof typeof COMMERCIAL_TABS;
export const COMMERCIAL_TAB_IDS = ["painel", "clientes", "vendas", "relatorios", "evolucao", "comparativo", "filtragem"] as const satisfies readonly CommercialTab[];
export const COMMERCIAL_STATUSES = ["Em análise", "Ativa", "Cancelada"] as const;
export const commercialPath = (brand: CommercialBrand, tab: CommercialTab) => `${COMMERCIAL_AREAS[brand].root}${COMMERCIAL_TABS[tab].path}` as const;
export const commercialModule = (brand: CommercialBrand, tab: CommercialTab) => `page:${commercialPath(brand, tab)}` as const;
export const isCommercialPath = (path: string) => Object.values(COMMERCIAL_AREAS).some(({ root }) => path === root || path.startsWith(`${root}/`));
