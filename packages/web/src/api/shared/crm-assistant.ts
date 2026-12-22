import { z } from "zod";
import type { ModuleKey } from "../permissions";

export const DASHBOARD_LINKS = {
  vendas: { label: "Vendas", path: "/vendas", permission: "vendas" },
  clientes: { label: "Clientes", path: "/clientes", permission: "clientes" },
  agenda: { label: "Agenda", path: "/agenda", permission: "agenda" },
  metas: { label: "Metas", path: "/metas", permission: "metas" },
  relatorios: { label: "Relatórios", path: "/relatorios", permission: "relatorios" },
  campanhas: { label: "Campanhas", path: "/campanhas", permission: "campanhas" },
  territorios: { label: "Gestão de Territórios", path: "/gestao-territorios", permission: "gestao-territorios" },
  simulador: { label: "Simulador RES/NEG", path: "/simulador-res-neg", permission: "simulador-iberdrola" },
} as const satisfies Record<string, { label: string; path: string; permission: ModuleKey }>;

const title = z.string().trim().min(1).max(80).nullable();
const subtitle = z.string().trim().min(1).max(220).nullable();
const notice = z.string().trim().min(1).max(420).nullable();
const shortcuts = z.array(z.enum(Object.keys(DASHBOARD_LINKS) as (keyof typeof DASHBOARD_LINKS)[])).max(5).refine((items) => new Set(items).size === items.length);
export const dashboardAppearance = z.object({ title, subtitle, notice, shortcuts }).strict();
export const dashboardChanges = dashboardAppearance.partial();
export type DashboardAppearance = z.infer<typeof dashboardAppearance>;
export const defaultAppearance: DashboardAppearance = { title: null, subtitle: null, notice: null, shortcuts: [] };
export const dashboardFields = { title: "Título", subtitle: "Texto introdutório", notice: "Aviso", shortcuts: "Atalhos" } as const;

export const assistantMessage = z.object({ role: z.enum(["user", "assistant"]), content: z.string().trim().min(1).max(5000) }).strict();
export const monthInput = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

export function maskIdentifiers(text: string) {
  return text
    .replace(/\b[\w.%+-]+@[\w.-]+\.[A-Za-z]{2,}\b/g, "[email omitido]")
    .replace(/\bPT\s*50(?:[\s.-]*\d){21}\b/gi, "[IBAN omitido]")
    .replace(/\bPT(?:[\s.-]*\d){16}[\s.-]*[A-Z]{2}\b/gi, "[CPE omitido]")
    .replace(/\b(?:IB|VD)-\d{4}-\d{3,9}\b|(?:\+351[\s.-]*)?\b\d(?:[\s.-]*\d){8,}\b/gi, (value) => /^(?:IB|VD)-/i.test(value) ? value : "[número omitido]");
}
