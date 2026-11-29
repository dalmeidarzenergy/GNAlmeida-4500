import { z } from "zod";
import { getSaleForm, SERVICE_LABELS, SUPPLIER, telecomServiceKey, type Details, type FieldDef } from "./client-forms";
import { DEFAULT_AREAS, MENU_CATALOG } from "./workspace-navigation";

export const SETTINGS_PATH = "/definicoes/areas-e-tipos-de-venda";
export const TYPE_KEY = "_saleType";
const id = z.string().regex(/^[a-z0-9-]{1,50}$/);
const label = z.string().trim().min(1).max(100);
const fieldKey = z.string().regex(/^custom_[a-z0-9-]{1,50}$/);
export const saleServiceInput = z.string().refine((v) => SERVICE_LABELS.includes(v) || telecomServiceKey.test(v), "Serviço inválido.");
const paths = new Set(MENU_CATALOG.map((m) => m.path));
const area = z.object({ id, label, parentId: id.nullable(), supplier: label.nullable() });
const saleType = z.object({ id, label, archived: z.boolean() });
const customField = z.object({ key: fieldKey, label, kind: z.enum(["text", "textarea", "tel", "date", "yesno"]), archived: z.boolean() });
const rule = z.object({ typeId: id.nullable(), service: saleServiceInput, hidden: z.array(z.string().max(60)).max(150), order: z.array(z.string().max(60)).max(150) });

// These optional fields participate in workflows or reporting, not just data entry.
const operational = new Set([
  "contractNumber", "signatureDate", "district", "municipality", "city", "campaign", "campaignGas", "w2lCallDate",
  "leedNumber", "leedCreatedAt", "leedStatus", "koReason", "vtvStatus", "vtvStatusGas", "saleStatus", "saleStatusGas",
  "proposalNumber", "proposalStatus", "tipo", "consumption", "contractDuration", "credit", "points",
  "voltageLevel", "oldSupplier", "oldSupplierGas", "ddc", "fe", "pel", "mgi", "consent",
]);
export const isProtectedField = (f: FieldDef) => !!f.required || operational.has(f.key);
const unique = (keys: string[]) => keys.length === new Set(keys).size;
export const saleSupplierKey = (value: string) => value.trim().normalize("NFC").toLocaleUpperCase("pt-PT");

export const companyKinds = ["comercializador", "operador"] as const;
export const salesSectors = ["energia", "telecom"] as const;
export type SalesSector = typeof salesSectors[number];
export const salesSector = (c: Pick<Workspace, "companyKinds"> | undefined, name: string): SalesSector => companyKind(c, name) === "operador" ? "telecom" : "energia";
export type CompanyKind = typeof companyKinds[number];
export const companyKindLabel = (kind: CompanyKind) => kind === "operador" ? "Operador" : "Comercializador";
const defaultOperators = ["MEO", "NOS", "VODAFONE"];
export function companyKind(c: Pick<Workspace, "companyKinds"> | undefined, name: string): CompanyKind {
  const key = saleSupplierKey(name);
  return c?.companyKinds[key] ?? (defaultOperators.includes(key) ? "operador" : "comercializador");
}
export function operatorKeys(c: Workspace) {
  return [...new Set([...defaultOperators, ...c.suppliers.map(saleSupplierKey)].filter((s) => companyKind(c, s) === "operador"))];
}
export function telecomOptions(c: Workspace, supplier?: string, activeOnly = false) {
  return c.telecomServices.filter((s) => (!activeOnly || !s.archived) && (!supplier || s.operators.some((name) => saleSupplierKey(name) === saleSupplierKey(supplier))));
}
export function canUseSaleService(c: Workspace, supplier: string, service: string) {
  return companyKind(c, supplier) === "operador"
    ? telecomOptions(c, supplier, true).some((s) => s.id === service)
    : SERVICE_LABELS.includes(service);
}
export function serviceLabel(c: Workspace | undefined, key: string | null) {
  return c?.telecomServices.find((s) => s.id === key)?.label ?? key;
}
export const workspaceSchema = z.object({
  areas: z.array(area).min(1).max(100),
  menus: z.record(z.string().max(100), z.array(id).min(1).max(100)),
  suppliers: z.array(label).min(1).max(100),
  companyKinds: z.record(label, z.enum(companyKinds)).default({}),
  telecomServices: z.array(z.object({ id: z.string().regex(telecomServiceKey), label, operators: z.array(label).max(100), archived: z.boolean() })).max(100).default([]),
  types: z.array(saleType).min(1).max(100),
  fields: z.array(customField).max(100),
  forms: z.array(rule).max(505),
}).superRefine((c, ctx) => {
  const fail = (message: string) => ctx.addIssue({ code: "custom", message });
  if (!unique(c.areas.map((a) => a.id))) fail("Há áreas com identificadores repetidos.");
  const fixed = c.areas.find((a) => a.id === "definicoes");
  if (!fixed || fixed.parentId || fixed.supplier || fixed.label !== "Definições") fail("A área Definições é fixa.");
  const byId = new Map(c.areas.map((a) => [a.id, a]));
  if (!unique(c.suppliers.map(saleSupplierKey)) || !c.suppliers.includes(SUPPLIER)) fail("A lista de empresas tem de incluir IBERDROLA e não pode conter duplicados.");
  if (Object.keys(c.companyKinds).some((k) => !c.suppliers.some((s) => saleSupplierKey(s) === k)) || companyKind(c, SUPPLIER) !== "comercializador") fail("Classificação de empresa inválida. IBERDROLA é um comercializador.");
  if (!unique(c.telecomServices.map((s) => s.id)) || !unique(c.telecomServices.map((s) => saleSupplierKey(s.label))) || c.telecomServices.some((s) => !unique(s.operators) || s.operators.some((n) => !c.suppliers.includes(n) || companyKind(c, n) !== "operador"))) fail("Cada botão deve ter um nome único e só pode ser atribuído a operadores.");
  for (const a of c.areas) {
    if (a.parentId && (a.parentId === a.id || byId.get(a.parentId)?.parentId !== null)) fail(`Área principal inválida em «${a.label}».`);
    if (a.supplier && (!a.parentId || !c.suppliers.includes(a.supplier) || !c.menus["/vendas"]?.includes(a.id))) fail(`Associe «${a.label}» ao menu Vendas e a uma empresa válida.`);
  }
  for (const m of MENU_CATALOG) if (!(m.path in c.menus)) fail(`Falta atribuir o menu «${m.label}».`);
  for (const [path, areas] of Object.entries(c.menus)) {
    if (!paths.has(path) || (path !== "/vendas" && areas.length !== 1) || !unique(areas) || areas.some((id) => !byId.has(id))) fail(`Atribuição de menu inválida: ${path}.`);
  }
  if (!unique(c.types.map((t) => t.id)) || !unique(c.types.map((t) => saleSupplierKey(t.label))) || !c.types.some((t) => !t.archived)) fail("Mantenha pelo menos um tipo ativo, sem nomes nem identificadores repetidos.");
  if (!unique(c.fields.map((f) => f.key))) fail("Há campos com identificadores repetidos.");
  if (!unique(c.forms.map((r) => `${r.typeId ?? ""}:${r.service}`))) fail("Há regras de formulário repetidas.");
  for (const r of c.forms) {
    if (telecomServiceKey.test(r.service) && !c.telecomServices.some((s) => s.id === r.service)) fail("Serviço de telecomunicações desconhecido.");
    if (r.typeId && !c.types.some((t) => t.id === r.typeId)) fail("Tipo de venda desconhecido na configuração de um formulário.");
    const base = getSaleForm(r.service) ?? [];
    const keys = new Set([...base.map((f) => f.key), ...c.fields.map((f) => f.key)]);
    if (!unique(r.hidden) || !unique(r.order) || [...r.hidden, ...r.order].some((k) => !keys.has(k))) fail("Uma regra do formulário contém campos inválidos ou repetidos.");
    if (base.some((f) => isProtectedField(f) && r.hidden.includes(f.key))) fail("Não pode ocultar campos obrigatórios ou operacionais.");
  }
});

export type Workspace = z.infer<typeof workspaceSchema>;
export type WorkspaceArea = Workspace["areas"][number];
export type FormRule = Workspace["forms"][number];

export function supplierPanelArea(config: Workspace, id: string | null) {
  const area = config.areas.find((a) => a.id === id);
  if (!area?.parentId || !area.supplier || !config.menus["/vendas"]?.includes(area.id)) return undefined;
  return { ...area, supplier: area.supplier };
}

export const DEFAULT_WORKSPACE: Workspace = {
  areas: DEFAULT_AREAS,
  menus: Object.fromEntries(MENU_CATALOG.map((m) => [m.path, [m.area]])),
  suppliers: [SUPPLIER],
  companyKinds: {}, telecomServices: [],
  types: [
    { id: "residencial", label: "Residencial", archived: false },
    { id: "empresarial", label: "Empresarial", archived: false },
  ],
  fields: [], forms: [],
};

export function typeIdOf(details?: Details | null) {
  return typeof details?.[TYPE_KEY] === "string" ? details[TYPE_KEY] : null;
}

export function fieldsFor(c: Workspace, service: string, typeId: string | null, base = getSaleForm(service) ?? []) {
  const rule = c.forms.find((r) => r.service === service && r.typeId === typeId) ?? c.forms.find((r) => r.service === service && r.typeId === null);
  const fields: FieldDef[] = [...base, ...c.fields.filter((f) => !f.archived).map(({ key, label, kind }) => ({ key, label, kind }))];
  const rank = new Map(rule?.order.map((k, i) => [k, i]));
  return fields.filter((f) => !rule?.hidden.includes(f.key) || isProtectedField(f)).sort((a, b) => (rank.get(a.key) ?? Infinity) - (rank.get(b.key) ?? Infinity));
}
