import { z } from "zod";
import { and, count, desc, eq, gte, inArray, like, lt, or, sql } from "drizzle-orm";
import { ORPCError } from "@orpc/server";
import {
  CORE_MAP,
  DEFAULT_SALE_STATUS,
  SALE_COUNTED,
  SALE_STATUS,
  SERVICE_LABELS,
  SUPPLIER,
  clientTypeFromNif,
  getSaleForm,
  validateDetails,
  withCustomSuppliers,
  type Details,
  type FieldDef,
} from "../shared/client-forms";
import { fieldsFor, saleSupplierKey, supplierPanelArea, TYPE_KEY, typeIdOf, type Workspace } from "../shared/workspace-config";
import { readWorkspace } from "./workspace-config";
import { requireView, requireEdit, requireRoles } from "../middleware/auth";
import { db } from "../database";
import { clients, employees, leadDocuments, leadReports, leads, saleStatusHistory, sales as salesTbl, salesTargets, suppliers as supTbl, teamMemberships, teams, user } from "../database/schema";
import { localPhotoUrl } from "../lib/s3";
import { removePublic, writePublic } from "../lib/public-files";
import { activeInMonth } from "../shared/hierarchy";
import { notifySaleImmediate, notifyAdminsSaleReady } from "../lib/notify";

/** Cliente = só os dados principais: nome, telemóvel, NIF e gestor. */
const clientInput = z.object({
  name: z.string().trim().min(1, "Indique o nome do cliente."),
  phone: z.string().trim().min(1, "Indique o telemóvel do cliente."),
  nif: z.string().trim().regex(/^\d{9}$/, "O NIF tem de ter 9 dígitos."),
  ownerId: z.number().nullable().optional(),
});

const detailsSchema = z.record(z.string(), z.union([z.string(), z.boolean(), z.null()]));

/** Estados pelos quais passa uma lead em tratamento. */
const LEAD_STAGES = ["nova", "contacto", "proposta", "negociacao", "docs"] as const;
/** Tipos de documento que se anexam a uma lead. */
const LEAD_DOC_KINDS = ["fatura", "identificacao", "contrato", "cpe", "outro"] as const;
/** Tipo de report: atualização do processo, contacto/visita ou problema a resolver. */
const LEAD_REPORT_KINDS = ["atualizacao", "contacto", "problema"] as const;
/** Obstáculos que o comercial sinaliza num report de problema. */
const LEAD_PROBLEM_TYPES = ["ko", "documento", "sem-resposta", "dados", "outro"] as const;
/** Anexos por report (cada um até 12 MB). */
const MAX_REPORT_FILES = 10;
/** Ficheiros ate 12 MB (base64). Acima disto o corpo do pedido fica enorme. */
const MAX_LEAD_UPLOAD = 12 * 1024 * 1024;

/** Lead = formulário completo da venda do serviço escolhido + dados de tratamento. */
const leadInput = z.object({
  service: z.enum(SERVICE_LABELS as [string, ...string[]], { message: "Indique o serviço a aderir (LUZ, GÁS, DUAL ou SOLAR)." }),
  details: detailsSchema,
  stage: z.enum(LEAD_STAGES).default("nova"),
  email: z.string().trim().nullable().optional(),
  /** Como chegou a lead (texto livre). */
  source: z.string().trim().nullable().optional(),
  /** Data prevista de fecho (YYYY-MM-DD). */
  expectedClose: z.string().trim().nullable().optional(),
  /** Comercial responsável (ignorado para vendedores: são sempre eles). */
  ownerId: z.number().nullable().optional(),
});

/** Report da venda: o que foi feito, o estado em que ficou, seguimento e anexos. */
const leadReportInput = z.object({
  leadId: z.number(),
  kind: z.enum(LEAD_REPORT_KINDS).default("atualizacao"),
  stage: z.enum(LEAD_STAGES).nullable().optional(),
  problemType: z.enum(LEAD_PROBLEM_TYPES).nullable().optional(),
  note: z.string().trim().min(3, "Escreva o que foi feito ou o que falta."),
  followUp: z.string().trim().nullable().optional(),
  /** Muda o estado da lead para `stage` (o report guarda sempre o estado). */
  moveStage: z.boolean().default(false),
  files: z
    .array(
      z.object({
        name: z.string().min(1, "Indique o nome do documento."),
        content: z.string(),
        mime: z.string().nullable().optional(),
        kind: z.enum(LEAD_DOC_KINDS).default("outro"),
      }),
    )
    .optional(),
});

/** Colunas de pesquisa da lead, tiradas do formulário da venda. */
function leadCore(details: Details, email?: string | null) {
  const name = String(details.name ?? "").trim();
  if (!name) throw new ORPCError("BAD_REQUEST", { message: "Indique o nome do cliente." });
  return {
    name,
    nif: String(details.nif ?? "").trim() || null,
    phone: String(details.contact ?? "").trim() || null,
    email: String(email ?? "").trim() || null,
  };
}

/** Lead que o utilizador pode tratar (vendedor: só as dele; chefe: as da equipa). */
async function scopedLead(ctx: Ctx, id: number) {
  const own = scopeSeller(ctx);
  const team = await scopeSellerIds(ctx);
  const [lead] = await db.select().from(leads).where(eq(leads.id, id));
  if (!lead) throw new ORPCError("NOT_FOUND", { message: "Lead não encontrada." });
  const denied = own ? lead.ownerId !== own : team && lead.ownerId != null && !team.includes(lead.ownerId);
  if (denied) throw new ORPCError("NOT_FOUND", { message: "Lead não encontrada." });
  return lead;
}

function decodeLeadUpload(content: string, fallbackMime: string) {
  const m = content.match(/^data:([^;]+);base64,/);
  if (!m) throw new ORPCError("BAD_REQUEST", { message: "Ficheiro inválido." });
  const mime = m[1] || fallbackMime;
  const buf = Buffer.from(content.slice(m[0].length), "base64");
  if (buf.byteLength > MAX_LEAD_UPLOAD) {
    throw new ORPCError("BAD_REQUEST", { message: "Ficheiro demasiado grande (máximo 12 MB)." });
  }
  return { mime, buf };
}

function leadFileExt(mime: string, name: string) {
  const fromName = name.includes(".") ? name.split(".").pop()!.toLowerCase() : "";
  if (fromName && /^[a-z0-9]{1,6}$/.test(fromName)) return fromName;
  const map: Record<string, string> = {
    "application/pdf": "pdf",
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/heic": "heic",
  };
  return map[mime] ?? "bin";
}

/** Venda: serviço + formulário completo (inclui nome/NIF/contacto do cliente). */
const saleFormInput = z.object({
  service: z.enum(SERVICE_LABELS as [string, ...string[]], { message: "Indique o serviço a aderir (LUZ, GÁS, DUAL ou SOLAR)." }),
  details: detailsSchema,
  supplier: z.string().trim().min(1).max(100).optional(),
  typeId: z.string().max(50).nullable().optional(),
  areaId: z.string().max(50).optional(),
  /** Gestor do cliente / vendedor da venda (ignorado para vendedores: são sempre eles). */
  ownerId: z.number().nullable().optional(),
  /** Cliente já registado (opcional). Sem ele, procura-se pelo NIF ou cria-se um novo. */
  clientId: z.number().nullable().optional(),
});

/** Linha do Excel já convertida para os campos do formulário. */
const importRow = z.object({
  row: z.number(),
  service: saleFormInput.shape.service,
  supplier: saleFormInput.shape.supplier,
  typeId: saleFormInput.shape.typeId,
  saleNumber: z.string().trim().min(1).max(100).optional(),
  details: detailsSchema,
  sellerId: z.number(),
  statusDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  /** Serviço detetado pelo CPE/CUI (não veio do Excel): numa venda existente mantém-se o serviço dela. */
  serviceAuto: z.boolean().optional(),
  /** Vendedor por defeito (não veio do Excel): numa venda existente mantém-se o vendedor dela. */
  sellerDefault: z.boolean().optional(),
  /** Campos preenchidos com o valor por defeito (não vieram do Excel): numa venda existente mantêm-se os valores dela. */
  defaulted: z.array(z.string()).optional(),
});

const contractKey = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, "").toUpperCase() : "");

/**
 * Venda já registada com o mesmo CPE (luz) ou CUI (gás), a mais recente.
 * Se as duas tiverem número de contrato e forem diferentes, não é a mesma venda (cria-se uma nova).
 */
async function findByMeter(details: Details, supplier: string) {
  const conds = [];
  if (typeof details.cpe === "string" && details.cpe) conds.push(sql`json_extract(${salesTbl.details}, '$.cpe') = ${details.cpe}`);
  if (typeof details.cui === "string" && details.cui) conds.push(sql`json_extract(${salesTbl.details}, '$.cui') = ${details.cui}`);
  if (!conds.length) return undefined;
  const rows = await db.select().from(salesTbl).where(and(eq(salesTbl.supplier, supplier), or(...conds))).orderBy(desc(salesTbl.date), desc(salesTbl.id));
  const contract = contractKey(details.contractNumber);
  return rows.find((r) => {
    const other = contractKey(r.details?.contractNumber);
    return !contract || !other || contract === other;
  });
}

const saleStatus = z.enum(SALE_STATUS as [string, ...string[]], { message: "Estado da venda inválido." });
const countedSql = sql.join(SALE_COUNTED.map((s) => sql`${s}`), sql`, `);
const COUNTED = SALE_COUNTED;

type Ctx = { role: string; employeeId: number | null };
function scopeSeller(ctx: Ctx) {
  if (ctx.role === "vendedor") {
    if (!ctx.employeeId) throw new ORPCError("FORBIDDEN", { message: "A sua conta ainda não está associada a um vendedor. Peça ao administrador." });
    return ctx.employeeId;
  }
  return null;
}

/** Chefe de equipa: as vendas/clientes dele próprio e dos membros das equipas que chefia. */
async function scopeSellerIds(ctx: Ctx) {
  if (ctx.role === "chefe") {
    if (!ctx.employeeId) return [];
    const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Lisbon" });
    const led = await db.select({ id: teams.id }).from(teams).where(eq(teams.leaderId, ctx.employeeId));
    const out = new Set<number>([ctx.employeeId]);
    for (const t of led) {
      const mem = await db
        .select({ id: teamMemberships.employeeId })
        .from(teamMemberships)
        .where(and(eq(teamMemberships.teamId, t.id), sql`${teamMemberships.startDate} <= ${today}`, sql`(${teamMemberships.endDate} is null or ${teamMemberships.endDate} >= ${today})`));
      for (const m of mem) out.add(m.id);
    }
    return [...out];
  }
  return null;
}

/** Âmbito partilhado pela listagem de vendas e pelo painel de subárea. */
async function orderSellerWhere(ctx: Ctx) {
  const sellerId = scopeSeller(ctx);
  const teamScope = await scopeSellerIds(ctx);
  return sellerId ? eq(salesTbl.sellerId, sellerId) : teamScope ? inArray(salesTbl.sellerId, teamScope.length ? teamScope : [-1]) : undefined;
}

/**
 * As vendas so podem ser atribuidas a quem esta ativo. Suspensos e inativos
 * ficam de fora, tal como quem ja nao existe na tabela de funcionarios.
 */
async function assertActiveEmployee(id: number | null) {
  if (id == null) return;
  const [e] = await db.select({ status: employees.status, name: employees.name }).from(employees).where(eq(employees.id, id));
  if (!e) throw new ORPCError("BAD_REQUEST", { message: "Vendedor nao encontrado." });
  if (e.status !== "ativo") {
    throw new ORPCError("BAD_REQUEST", {
      message: `${e.name} nao esta ativo (${e.status}) e nao pode registar vendas.`,
    });
  }
}

async function resolveOwner(ctx: Ctx, ownerId: number | null | undefined) {
  const own = scopeSeller(ctx);
  if (own) return own;
  if (!ownerId) return null;
  await assertActiveEmployee(ownerId);
  return ownerId;
}

async function assertNifFree(nif: string, exceptId?: number) {
  const [dup] = await db.select({ id: clients.id, name: clients.name }).from(clients).where(eq(clients.nif, nif));
  if (dup && dup.id !== exceptId) throw new ORPCError("BAD_REQUEST", { message: `Já existe um cliente com o NIF ${nif}: ${dup.name}.` });
}

async function nextNumber(date: string) {
  const year = date.slice(0, 4);
  const rows = await db.select({ number: salesTbl.number }).from(salesTbl).where(like(salesTbl.number, `VD-${year}-%`));
  const max = rows.reduce((m, r) => Math.max(m, Number(r.number.split("-")[2]) || 0), 0);
  return `VD-${year}-${String(max + 1).padStart(4, "0")}`;
}

/** Data de hoje em Lisboa (YYYY-MM-DD). */
const todayLisbon = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Lisbon" });

/** Regista uma mudança de estado (só quando o estado muda de facto). */
async function logStatus(saleId: number, energy: "luz" | "gas", status: string | null | undefined, previous: string | null | undefined, userId: string) {
  if (!status || status === previous) return;
  await db.insert(saleStatusHistory).values({ saleId, energy, status, changedOn: todayLisbon(), changedBy: userId });
}
const gasStatus = (d: Details | null | undefined) => (typeof d?.saleStatusGas === "string" ? d.saleStatusGas : null);

/**
 * Formulário do serviço já com os comercializadores acrescentados pelo utilizador.
 * A validação tem de ver exatamente as mesmas opções que o formulário mostra, senão
 * uma venda com um comercializador novo era recusada.
 */
async function saleFormWithCustom(service: string) {
  const base = getSaleForm(service);
  if (!base) return null;
  const custom = await db.select({ name: supTbl.name, scopes: supTbl.scopes }).from(supTbl);
  return base.map((f) => withCustomSuppliers(f, custom));
}

function resolveSaleSupplier(config: Workspace, requested?: string, areaId?: string, current?: string) {
  const area = config.areas.find((a) => a.id === areaId);
  if (areaId && (!area || !config.menus["/vendas"]?.includes(areaId))) throw new ORPCError("BAD_REQUEST", { message: "A área de vendas já não está disponível." });
  const name = requested ?? area?.supplier ?? current ?? SUPPLIER;
  const supplier = config.suppliers.find((s) => saleSupplierKey(s) === saleSupplierKey(name)) ?? (name === current ? current : undefined);
  if (!supplier || (area?.supplier && area.supplier !== supplier)) throw new ORPCError("BAD_REQUEST", { message: "Comercializador inválido para esta vista." });
  return supplier;
}

function configuredSaleForm(config: Workspace, service: string, type: string | null | undefined, input: Details, existing: Details | null | undefined, base: FieldDef[] | null, importing = false) {
  const previousType = typeIdOf(existing);
  const typeId = type === undefined ? previousType : type;
  const def = config.types.find((t) => t.id === typeId);
  // Reimportar um ficheiro histórico de um tipo arquivado é permitido para vendas que já o tenham.
  if (typeId && (!def || def.archived) && typeId !== previousType) throw new ORPCError("BAD_REQUEST", { message: "Tipo de venda indisponível." });
  const form = fieldsFor(config, service, typeId, base ?? []);
  const custom = new Set(config.fields.map((field) => field.key));
  const raw = { ...input };
  // Nunca aceitar chaves personalizadas arbitrárias ou alterações a campos ocultos.
  for (const k of Object.keys(raw)) {
    if (k === TYPE_KEY || k.startsWith("custom_")) delete raw[k];
  }
  for (const f of form) {
    if (!custom.has(f.key) || !(f.key in input)) continue;
    const value = input[f.key];
    if (value !== null && value !== "" && (f.kind === "yesno" ? typeof value !== "boolean" : typeof value !== "string" || value.length > 5000 || (f.kind === "date" && !validDay(value)))) {
      throw new ORPCError("BAD_REQUEST", { message: `Valor inválido no campo «${f.label}».` });
    }
    raw[f.key] = value;
  }
  const result = splitSaleForm(service, raw, form);
  const active = new Set(form.map((f) => f.key));
  // Conservar extensões existentes e valores de campos ocultos/arquivados, não os readmitir da entrada.
  const hiddenBase = new Set((base ?? []).filter((f) => !active.has(f.key)).map((f) => f.key));
  const baseKeys = new Set(Object.values(SERVICE_LABELS).flatMap((s) => (getSaleForm(s) ?? []).map((f) => f.key)));
  for (const [k, v] of Object.entries(existing ?? {})) {
    if (k === TYPE_KEY || k in result.details || k in CORE_MAP) continue;
    if (k.startsWith("custom_") || hiddenBase.has(k) || (!baseKeys.has(k) && !["amigo", "w2l", "w2lCallDate", "w2lAdvanced", "koReason"].includes(k))) result.details[k] = v;
  }
  if (importing) {
    for (const k of ["amigo", "w2l", "w2lCallDate", "w2lAdvanced", "koReason"]) if (k in (existing ?? {}) && !(k in result.details)) result.details[k] = existing![k];
  }
  if (typeId) result.details[TYPE_KEY] = typeId;
  return result;
}

function validDay(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.valueOf()) && d.toISOString().slice(0, 10) === value;
}

/** Valida o formulário da venda e separa os dados do cliente (nome, NIF, contacto) dos dados da venda. */
function splitSaleForm(service: string, details: Details, customForm?: FieldDef[] | null) {
  const form = customForm ?? getSaleForm(service);
  if (!form) throw new ORPCError("BAD_REQUEST", { message: "Serviço inválido." });
  const values: Details = { ...details };
  // Leads W2L só precisam de nome, NIF e contacto — o resto é opcional.
  if (values.w2l !== true) {
    const err = validateDetails(form, values);
    if (err) throw new ORPCError("BAD_REQUEST", { message: err });
  }
  const core: Record<string, string> = {};
  for (const k of Object.keys(CORE_MAP)) {
    core[k] = String(values[k] ?? "").trim();
    delete values[k];
  }
  const allowed = new Set(form.map((f) => f.key));
  // A caixa +AMIGO vive ao lado do campo de campanha, mas não é um campo do formulário.
  allowed.add("amigo");
  // A caixa W2L também vive ao lado do campo de campanha.
  allowed.add("w2l");
  // Data para a chamada (W2L) — campo livre, não faz parte do formulário.
  allowed.add("w2lCallDate");
  // Flag que indica que a lead W2L já foi avançada para Vendas.
  allowed.add("w2lAdvanced");
  // Motivo livre do KO (aparece só quando o Estado VTV é KO); mantém-se em qualquer serviço.
  allowed.add("koReason");
  for (const k of Object.keys(values)) if (!allowed.has(k)) delete values[k];
  if (typeof values.amigo !== "boolean") delete values.amigo;
  if (typeof values.w2l !== "boolean") delete values.w2l;
  // Se W2L não está ativo, limpa os campos da leed
  if (!values.w2l) { delete values.leedNumber; delete values.leedCreatedAt; delete values.leedStatus; delete values.w2lCallDate; delete values.w2lAdvanced; }
  const status = typeof values.saleStatus === "string" && SALE_STATUS.includes(values.saleStatus) ? values.saleStatus : DEFAULT_SALE_STATUS;
  values.saleStatus = status;
  if (service === "DUAL") {
    const g = values.saleStatusGas;
    values.saleStatusGas = typeof g === "string" && SALE_STATUS.includes(g) ? g : DEFAULT_SALE_STATUS;
  }
  const sig = values.signatureDate;
  const date = typeof sig === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sig) ? sig : new Date().toISOString().slice(0, 10);
  return { core: { name: core.name, nif: core.nif, phone: core.contact }, details: values, status, date };
}

/** Encontra (por id ou NIF) ou cria o cliente da venda e atualiza os dados principais. */
async function upsertSaleClient(ctx: Ctx, core: { name: string; nif: string; phone: string }, ownerId: number | null, clientId?: number | null) {
  let existing = clientId ? (await db.select().from(clients).where(eq(clients.id, clientId)))[0] : undefined;
  if (clientId && !existing) throw new ORPCError("BAD_REQUEST", { message: "Cliente não encontrado." });
  if (!existing) existing = (await db.select().from(clients).where(eq(clients.nif, core.nif)))[0];
  if (existing) {
    const own = scopeSeller(ctx);
    if (own && existing.ownerId && existing.ownerId !== own) {
      throw new ORPCError("FORBIDDEN", { message: `O cliente com o NIF ${core.nif} pertence a outro gestor.` });
    }
    if (existing.nif !== core.nif) await assertNifFree(core.nif, existing.id);
    await db
      .update(clients)
      .set({ ...core, type: clientTypeFromNif(core.nif), ownerId: existing.ownerId ?? ownerId })
      .where(eq(clients.id, existing.id));
    return existing.id;
  }
  const [row] = await db.insert(clients).values({ ...core, type: clientTypeFromNif(core.nif), ownerId }).returning();
  return row.id;
}

export const sales = {
  clients: {
    list: requireView("clientes").handler(async ({ context }) => {
      const own = scopeSeller(context);
      const teamScope = await scopeSellerIds(context);
      return db
        .select({
          id: clients.id,
          name: clients.name,
          type: clients.type,
          nif: clients.nif,
          phone: clients.phone,
          ownerId: clients.ownerId,
          ownerName: employees.name,
          createdAt: clients.createdAt,
          saleCount: sql<number>`(select count(*) from sales s where s.client_id = ${clients.id})`,
          activeCount: sql<number>`(select count(*) from sales s where s.client_id = ${clients.id} and s.status in (${countedSql}))`,
          lastSale: sql<string | null>`(select max(s.date) from sales s where s.client_id = ${clients.id})`,
          /** Meses (YYYY-MM) com vendas deste cliente e vendedores dessas vendas, para os filtros. */
          saleMonths: sql<string | null>`(select group_concat(distinct substr(s.date, 1, 7)) from sales s where s.client_id = ${clients.id})`,
          saleSellers: sql<string | null>`(select group_concat(distinct s.seller_id) from sales s where s.client_id = ${clients.id})`,
        })
        .from(clients)
        .leftJoin(employees, eq(employees.id, clients.ownerId))
        .where(own ? eq(clients.ownerId, own) : teamScope ? inArray(clients.ownerId, teamScope.length ? teamScope : [-1]) : undefined)
        .orderBy(clients.name);
    }),
    create: requireEdit("clientes").input(clientInput).handler(async ({ input, context }) => {
      const ownerId = await resolveOwner(context, input.ownerId);
      await assertNifFree(input.nif);
      const [row] = await db
        .insert(clients)
        .values({ name: input.name, phone: input.phone, nif: input.nif, type: clientTypeFromNif(input.nif), ownerId })
        .returning();
      return row;
    }),
    update: requireEdit("clientes").input(clientInput.extend({ id: z.number() })).handler(async ({ input, context }) => {
      const own = scopeSeller(context);
      const [c] = await db.select().from(clients).where(eq(clients.id, input.id));
      if (!c || (own && c.ownerId !== own)) throw new ORPCError("NOT_FOUND", { message: "Cliente não encontrado." });
      await assertNifFree(input.nif, input.id);
      const ownerId = own ? c.ownerId : await resolveOwner(context, input.ownerId);
      await db
        .update(clients)
        .set({ name: input.name, phone: input.phone, nif: input.nif, type: clientTypeFromNif(input.nif), ownerId })
        .where(eq(clients.id, input.id));
      return { ok: true };
    }),
    remove: requireEdit("clientes").input(z.object({ id: z.number() })).handler(async ({ input }) => {
      await db.delete(clients).where(eq(clients.id, input.id));
      return { ok: true };
    }),
    /** Elimina vários clientes de uma vez (as vendas destes clientes também são eliminadas). */
    removeMany: requireEdit("clientes").input(z.object({ ids: z.array(z.number()).min(1).max(2000) })).handler(async ({ input }) => {
      const ids = [...new Set(input.ids)];
      await db.delete(clients).where(inArray(clients.id, ids));
      return { ok: true, count: ids.length };
    }),
  },
  orders: {
    list: requireView("vendas").handler(async ({ context }) => {
      const sellerWhere = await orderSellerWhere(context);
      return db
        .select({
          id: salesTbl.id,
          number: salesTbl.number,
          clientId: salesTbl.clientId,
          clientName: clients.name,
          clientNif: clients.nif,
          clientPhone: clients.phone,
          supplier: salesTbl.supplier,
          service: salesTbl.service,
          details: salesTbl.details,
          sellerId: salesTbl.sellerId,
          sellerName: employees.name,
          date: salesTbl.date,
          status: salesTbl.status,
          alertsDisabled: salesTbl.alertsDisabled,
          ready: salesTbl.ready,
          /** Data em que a venda chegou ao estado Control (energia luz — o estado principal). */
          ctrlOn: sql<string | null>`(select min(${saleStatusHistory.changedOn}) from ${saleStatusHistory} where ${saleStatusHistory.saleId} = ${salesTbl.id} and ${saleStatusHistory.energy} = 'luz' and ${saleStatusHistory.status} = 'Control')`,
        })
        .from(salesTbl)
        .innerJoin(clients, eq(clients.id, salesTbl.clientId))
        .leftJoin(employees, eq(employees.id, salesTbl.sellerId))
        .where(sellerWhere)
        .orderBy(desc(salesTbl.date), desc(salesTbl.id));
    }),
    supplierPanel: requireView("vendas")
      .input(z.object({ areaId: z.string().regex(/^[a-z0-9-]{1,50}$/), month: z.string().regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/) }))
      .handler(async ({ input, context }) => {
        if (!context.permissions.painel?.view) throw new ORPCError("FORBIDDEN", { message: "Sem permissão para ver o painel." });
        const { config } = await readWorkspace();
        const area = supplierPanelArea(config, input.areaId);
        if (!area) throw new ORPCError("NOT_FOUND", { message: "O painel desta subárea não está disponível." });
        const sellerWhere = await orderSellerWhere(context);
        const [year, month] = input.month.split("-").map(Number);
        const months = Array.from({ length: 6 }, (_, i) => new Date(Date.UTC(year, month - 6 + i, 1)).toISOString().slice(0, 7));
        const saleMonth = sql<string>`substr(${salesTbl.date}, 1, 7)`;
        const rows = await db.select({ month: saleMonth, status: salesTbl.status, count: count() })
          .from(salesTbl)
          .where(and(
            eq(salesTbl.supplier, area.supplier), sellerWhere,
            gte(salesTbl.date, `${months[0]}-01`), lt(salesTbl.date, `${input.month}-32`),
            sql`(json_type(${salesTbl.details}, '$.w2l') is not 'true' or json_type(${salesTbl.details}, '$.w2lAdvanced') is 'true')`,
          ))
          .groupBy(saleMonth, salesTbl.status);
        const byMonth = new Map(months.map((m) => [m, 0]));
        for (const row of rows) byMonth.set(row.month, (byMonth.get(row.month) ?? 0) + row.count);
        const byStatus = rows.filter((row) => row.month === input.month)
          .map(({ status, count }) => ({ status, count })).sort((a, b) => b.count - a.count || a.status.localeCompare(b.status, "pt-PT"));
        return {
          supplier: area.supplier,
          total: byMonth.get(input.month) ?? 0,
          supplied: byStatus.find(({ status }) => status === "Em Fornecimento")?.count ?? 0,
          byStatus,
          byMonth: months.map((month) => ({ month, count: byMonth.get(month) ?? 0 })),
        };
      }),
    /** Nova venda: grava o formulário completo; o cliente é reutilizado (id ou NIF) ou criado. */
    create: requireEdit("vendas").input(saleFormInput).handler(async ({ input, context }) => {
      const ownerId = await resolveOwner(context, input.ownerId);
      const { config } = await readWorkspace();
      const supplier = resolveSaleSupplier(config, input.supplier, input.areaId);
      // Uma entrada W2L ainda não avançada é uma lead, não uma nova venda comercial.
      const pendingW2l = !input.areaId && input.details.w2l === true && input.details.w2lAdvanced !== true;
      if (!input.typeId && !pendingW2l) throw new ORPCError("BAD_REQUEST", { message: "Indique o tipo de venda." });
      const { core, details, status, date } = configuredSaleForm(config, input.service, input.typeId, input.details, null, await saleFormWithCustom(input.service));
      const sellerId = ownerId ?? null;
      const clientId = await upsertSaleClient(context, core, sellerId, input.clientId);
      const number = await nextNumber(date);
      const [row] = await db
        .insert(salesTbl)
        .values({ clientId, sellerId, date, status, supplier, service: input.service, details, total: 0, number })
        .returning();
      await logStatus(row.id, "luz", status, null, context.user.id);
      if (input.service === "DUAL") await logStatus(row.id, "gas", gasStatus(details), null, context.user.id);
      await notifySaleImmediate(row.id);
      return row;
    }),
    update: requireEdit("vendas").input(saleFormInput.extend({ id: z.number() })).handler(async ({ input, context }) => {
      const own = scopeSeller(context);
      const team = await scopeSellerIds(context);
      const where = and(eq(salesTbl.id, input.id), own ? eq(salesTbl.sellerId, own) : team ? inArray(salesTbl.sellerId, team.length ? team : [-1]) : undefined);
      const [existing] = await db.select().from(salesTbl).where(where);
      if (!existing) throw new ORPCError("NOT_FOUND", { message: "Venda não encontrada" });
      const ownerId = own ?? (input.ownerId === undefined ? existing.sellerId : await resolveOwner(context, input.ownerId));
      if (team && ownerId !== existing.sellerId && (ownerId == null || !team.includes(ownerId))) throw new ORPCError("FORBIDDEN", { message: "O vendedor não pertence à sua equipa." });
      const { config } = await readWorkspace();
      const supplier = resolveSaleSupplier(config, input.supplier, input.areaId, existing.supplier);
      const raw = { ...input.details, saleStatus: input.details.saleStatus ?? existing.status };
      const { core, details, status, date: formDate } = configuredSaleForm(config, input.service, input.typeId, raw, existing.details, await saleFormWithCustom(input.service));
      const date = details.signatureDate && details.signatureDate !== existing.details?.signatureDate ? formDate : existing.date;
      // Os dados principais do cliente editados na venda atualizam a ficha do cliente.
      const [c] = await db.select().from(clients).where(eq(clients.id, existing.clientId));
      if (c) {
        if (c.nif !== core.nif) await assertNifFree(core.nif, c.id);
        await db.update(clients).set({ ...core, type: clientTypeFromNif(core.nif) }).where(eq(clients.id, c.id));
      }
      await db.update(salesTbl).set({ supplier, service: input.service, details, status, date, sellerId: ownerId }).where(eq(salesTbl.id, input.id));
      await logStatus(input.id, "luz", status, existing.status, context.user.id);
      if (input.service === "DUAL") await logStatus(input.id, "gas", gasStatus(details), gasStatus(existing.details), context.user.id);
      await notifySaleImmediate(input.id);
      return { ok: true };
    }),
    setStatus: requireEdit("vendas")
      .input(z.object({ id: z.number(), status: saleStatus, energy: z.enum(["luz", "gas"]).optional() }))
      .handler(async ({ input, context }) => {
        const own = scopeSeller(context);
        const where = own ? and(eq(salesTbl.id, input.id), eq(salesTbl.sellerId, own)) : eq(salesTbl.id, input.id);
        const [sale] = await db.select({ details: salesTbl.details, service: salesTbl.service, status: salesTbl.status }).from(salesTbl).where(where);
        if (!sale) throw new ORPCError("NOT_FOUND", { message: "Venda não encontrada" });
        if (input.energy === "gas") {
          if (sale.service !== "DUAL") throw new ORPCError("BAD_REQUEST", { message: "Só as vendas DUAL têm estado do gás." });
          await db.update(salesTbl).set({ details: { ...sale.details, saleStatusGas: input.status } }).where(where);
          await logStatus(input.id, "gas", input.status, gasStatus(sale.details), context.user.id);
          await notifySaleImmediate(input.id);
          return { ok: true };
        }
        await db.update(salesTbl).set({ status: input.status, details: { ...sale.details, saleStatus: input.status } }).where(where);
        await logStatus(input.id, "luz", input.status, sale.status, context.user.id);
        await notifySaleImmediate(input.id);
        return { ok: true };
      }),
    /**
     * Liga/desliga os alertas (Vendas Críticas / Estado VTV) desta venda.
     * Só administradores, diretores e backoffice. O comercial pára de receber alertas da venda.
     */
    toggleAlerts: requireRoles("admin", "diretor", "backoffice")
      .input(z.object({ id: z.number(), disabled: z.boolean() }))
      .handler(async ({ input }) => {
        const [row] = await db.update(salesTbl).set({ alertsDisabled: input.disabled }).where(eq(salesTbl.id, input.id)).returning({ id: salesTbl.id, alertsDisabled: salesTbl.alertsDisabled });
        if (!row) throw new ORPCError("NOT_FOUND", { message: "Venda não encontrada" });
        return { ok: true, disabled: row.alertsDisabled };
      }),
    /**
     * Caixa do comercial: marca a venda como "tratável agora". Ao ativar, notifica
     * os administradores/diretores. O comercial só pode marcar as suas próprias vendas.
     */
    setReady: requireView("vendas")
      .input(z.object({ id: z.number(), ready: z.boolean() }))
      .handler(async ({ input, context }) => {
        const privileged = ["admin", "diretor", "backoffice"].includes(context.role);
        const own = scopeSeller(context);
        const where = privileged ? eq(salesTbl.id, input.id) : own ? and(eq(salesTbl.id, input.id), eq(salesTbl.sellerId, own)) : undefined;
        if (!where) throw new ORPCError("FORBIDDEN", { message: "Sem permissão para esta ação" });
        const [sale] = await db
          .select({ id: salesTbl.id, ready: salesTbl.ready, sellerName: employees.name })
          .from(salesTbl)
          .leftJoin(employees, eq(employees.id, salesTbl.sellerId))
          .where(where);
        if (!sale) throw new ORPCError("NOT_FOUND", { message: "Venda não encontrada" });
        const [row] = await db
          .update(salesTbl)
          .set({ ready: input.ready })
          .where(eq(salesTbl.id, input.id))
          .returning({ id: salesTbl.id, ready: salesTbl.ready });
        if (input.ready && !sale.ready) await notifyAdminsSaleReady(input.id, sale.sellerName);
        return { ok: true, ready: row.ready };
      }),
    /** Histórico de estados de uma venda (mais recente primeiro). */
    history: requireView("vendas").input(z.object({ id: z.number() })).handler(async ({ input, context }) => {
      const own = scopeSeller(context);
      const [sale] = await db.select({ id: salesTbl.id }).from(salesTbl).where(own ? and(eq(salesTbl.id, input.id), eq(salesTbl.sellerId, own)) : eq(salesTbl.id, input.id));
      if (!sale) throw new ORPCError("NOT_FOUND", { message: "Venda não encontrada" });
      return db
        .select({ id: saleStatusHistory.id, energy: saleStatusHistory.energy, status: saleStatusHistory.status, changedOn: saleStatusHistory.changedOn, changedBy: saleStatusHistory.changedBy, userName: user.name })
        .from(saleStatusHistory)
        .leftJoin(user, eq(user.id, saleStatusHistory.changedBy))
        .where(eq(saleStatusHistory.saleId, input.id))
        .orderBy(desc(saleStatusHistory.changedOn), desc(saleStatusHistory.id));
    }),
    /** Corrige a data de uma mudança de estado (só admin), por ex. quando o estado foi atualizado com atraso. */
    setHistoryDate: requireEdit("vendas")
      .input(z.object({ id: z.number(), changedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida.") }))
      .handler(async ({ input }) => {
        if (input.changedOn > todayLisbon()) throw new ORPCError("BAD_REQUEST", { message: "A data não pode ser no futuro." });
        await db.update(saleStatusHistory).set({ changedOn: input.changedOn }).where(eq(saleStatusHistory.id, input.id));
        return { ok: true };
      }),
    remove: requireEdit("vendas").input(z.object({ id: z.number() })).handler(async ({ input }) => {
      await db.delete(salesTbl).where(eq(salesTbl.id, input.id));
      return { ok: true };
    }),
    /**
     * Importação do Excel (só admin), em blocos de até 200 linhas.
     * Se já existir uma venda com o mesmo CPE ou CUI (e sem número de contrato diferente), essa venda é atualizada com os dados do Excel; senão cria-se uma venda nova.
     * O cliente é o que já existe com o mesmo NIF (sem alterar os dados) ou é criado.
     */
    importMany: requireRoles("admin").input(z.object({ rows: z.array(importRow).min(1).max(200), areaId: saleFormInput.shape.areaId })).handler(async ({ input, context }) => {
      if (!context.permissions.vendas?.edit) throw new ORPCError("FORBIDDEN", { message: "Sem permissão para editar vendas." });
      const { config } = await readWorkspace();
      const activeSellers = await db.select({ id: employees.id, name: employees.name }).from(employees).where(eq(employees.status, "ativo"));
      const counters = new Map<string, number>();
      const today = todayLisbon();
      const results: { row: number; ok: boolean; error?: string; number?: string; newClient?: boolean; updated?: boolean }[] = [];
      for (const r of input.rows) {
        try {
          const seller = activeSellers.find((s) => s.id === r.sellerId);
          if (!seller) throw new ORPCError("BAD_REQUEST", { message: "Vendedor não encontrado ou não está ativo." });
          if (r.statusDate && r.statusDate > today) throw new ORPCError("BAD_REQUEST", { message: "A data do estado não pode ser no futuro." });
          const supplier = resolveSaleSupplier(config, r.supplier, input.areaId);
          const existing = r.saleNumber
            ? (await db.select().from(salesTbl).where(and(eq(salesTbl.number, r.saleNumber), eq(salesTbl.supplier, supplier))))[0]
            : await findByMeter(r.details, supplier);
          if (r.saleNumber && !existing) throw new ORPCError("BAD_REQUEST", { message: "N.º de venda não encontrado neste comercializador. Deixe o número vazio para importar uma nova venda." });
          const service = existing && r.serviceAuto && existing.service ? existing.service : r.service;
          // Numa venda existente, os valores do Excel substituem os atuais; o que não veio no Excel mantém-se.
          let raw: Details = r.details;
          if (existing) {
            const defaulted = new Set(r.defaulted ?? []);
            raw = { ...existing.details, saleStatus: existing.status };
            for (const [k, v] of Object.entries(r.details)) if (!(defaulted.has(k) && raw[k] != null && raw[k] !== "")) raw[k] = v;
          }
          const { core, details, status, date: formDate } = configuredSaleForm(config, service, r.typeId, raw, existing?.details, await saleFormWithCustom(service), true);
          const date = existing && (!r.details.signatureDate || details.signatureDate === existing.details?.signatureDate) ? existing.date : formDate;
          const [found] = await db.select({ id: clients.id }).from(clients).where(eq(clients.nif, core.nif));
          const clientId = found?.id ?? (await db.insert(clients).values({ ...core, type: clientTypeFromNif(core.nif), ownerId: r.sellerId }).returning())[0].id;

          if (existing) {
            const sellerId = r.sellerDefault && existing.sellerId ? existing.sellerId : r.sellerId;
            await db.update(salesTbl).set({ clientId, sellerId, date, status, service, details }).where(eq(salesTbl.id, existing.id));
            const changedOn = r.statusDate ?? today;
            if (status !== existing.status) await db.insert(saleStatusHistory).values({ saleId: existing.id, energy: "luz", status, changedOn, changedBy: context.user.id });
            const g = gasStatus(details);
            if (service === "DUAL" && g && g !== gasStatus(existing.details)) {
              await db.insert(saleStatusHistory).values({ saleId: existing.id, energy: "gas", status: g, changedOn, changedBy: context.user.id });
            }
            results.push({ row: r.row, ok: true, number: existing.number, newClient: !found, updated: true });
            continue;
          }

          const year = date.slice(0, 4);
          if (!counters.has(year)) counters.set(year, Number((await nextNumber(date)).split("-")[2]) - 1);
          const n = (counters.get(year) ?? 0) + 1;
          counters.set(year, n);
          const number = `VD-${year}-${String(n).padStart(4, "0")}`;
          const [row] = await db
            .insert(salesTbl)
            .values({ clientId, sellerId: r.sellerId, date, status, supplier, service, details, total: 0, number })
            .returning();
          // Sem data do estado no Excel, usa-se a data da venda e a entrada fica marcada como estimada.
          const changedOn = r.statusDate ?? date;
          const changedBy = r.statusDate ? context.user.id : "importado";
          await db.insert(saleStatusHistory).values({ saleId: row.id, energy: "luz", status, changedOn, changedBy });
          const g = gasStatus(details);
          if (service === "DUAL" && g) await db.insert(saleStatusHistory).values({ saleId: row.id, energy: "gas", status: g, changedOn, changedBy });
          results.push({ row: r.row, ok: true, number, newClient: !found, updated: false });
        } catch (e) {
          results.push({ row: r.row, ok: false, error: e instanceof Error ? e.message : "Erro desconhecido." });
        }
      }
      return results;
    }),
    /** Elimina várias vendas de uma vez (o cliente mantém-se). */
    removeMany: requireEdit("vendas").input(z.object({ ids: z.array(z.number()).min(1).max(2000) })).handler(async ({ input }) => {
      const ids = [...new Set(input.ids)];
      await db.delete(salesTbl).where(inArray(salesTbl.id, ids));
      return { ok: true, count: ids.length };
    }),
  },
  /**
   * Clientes a ser tratados (leads). Fichas em tratamento: têm todos os dados
   * da conversão da venda e os documentos anexados, mas ainda não são clientes.
   * Só quando são avançadas é que nascem o cliente e a venda — até lá não
   * aparecem em Clientes nem em Vendas.
   */
  leads: {
    list: requireView("clientes-a-tratar").handler(async ({ context }) => {
      const own = scopeSeller(context);
      const teamScope = await scopeSellerIds(context);
      const scope = own
        ? eq(leads.ownerId, own)
        : teamScope
          ? inArray(leads.ownerId, teamScope.length ? teamScope : [-1])
          : undefined;
      return db
        .select({
          id: leads.id,
          name: leads.name,
          nif: leads.nif,
          phone: leads.phone,
          email: leads.email,
          service: leads.service,
          details: leads.details,
          stage: leads.stage,
          source: leads.source,
          expectedClose: leads.expectedClose,
          ownerId: leads.ownerId,
          ownerName: employees.name,
          convertedAt: leads.convertedAt,
          convertedClientId: leads.convertedClientId,
          convertedSaleId: leads.convertedSaleId,
          createdAt: leads.createdAt,
          docCount: sql<number>`(select count(*) from lead_documents d where d.lead_id = ${leads.id})`,
        })
        .from(leads)
        .leftJoin(employees, eq(employees.id, leads.ownerId))
        .where(scope ? and(sql`${leads.convertedAt} is null`, scope) : sql`${leads.convertedAt} is null`)
        .orderBy(desc(leads.createdAt), desc(leads.id));
    }),
    /** Ficha completa de uma lead (com os anexos). */
    get: requireView("clientes-a-tratar").input(z.object({ id: z.number() })).handler(async ({ input, context }) => {
      const lead = await scopedLead(context, input.id);
      const documents = await db.select().from(leadDocuments).where(eq(leadDocuments.leadId, lead.id)).orderBy(desc(leadDocuments.id));
      return { ...lead, documents };
    }),
    create: requireEdit("clientes-a-tratar").input(leadInput).handler(async ({ input, context }) => {
      const ownerId = await resolveOwner(context, input.ownerId);
      const core = leadCore(input.details, input.email);
      const [row] = await db
        .insert(leads)
        .values({
          ...core,
          service: input.service,
          details: input.details,
          stage: input.stage,
          source: input.source ?? null,
          expectedClose: input.expectedClose || null,
          ownerId,
        })
        .returning();
      return row;
    }),
    update: requireEdit("clientes-a-tratar")
      .input(leadInput.extend({ id: z.number() }))
      .handler(async ({ input, context }) => {
        const lead = await scopedLead(context, input.id);
        const ownerId = scopeSeller(context) ? lead.ownerId : await resolveOwner(context, input.ownerId);
        const core = leadCore(input.details, input.email);
        await db
          .update(leads)
          .set({
            ...core,
            service: input.service,
            details: input.details,
            stage: input.stage,
            source: input.source ?? null,
            expectedClose: input.expectedClose || null,
            ownerId,
          })
          .where(eq(leads.id, lead.id));
        return { ok: true };
      }),
    remove: requireEdit("clientes-a-tratar").input(z.object({ id: z.number() })).handler(async ({ input, context }) => {
      const lead = await scopedLead(context, input.id);
      const files = await db.select({ path: leadDocuments.path }).from(leadDocuments).where(eq(leadDocuments.leadId, lead.id));
      await db.delete(leadDocuments).where(eq(leadDocuments.leadId, lead.id));
      await db.delete(leads).where(eq(leads.id, lead.id));
      for (const f of files) removePublic(f.path);
      return { ok: true };
    }),
    /**
     * Avançar: a lead passa a cliente e a venda é criada com os dados já
     * recolhidos. Se faltar algum campo obrigatório da venda, a conversão é
     * recusada com a indicação do que falta — nada fica a meio.
     */
    advance: requireEdit("clientes-a-tratar").input(z.object({ id: z.number() })).handler(async ({ input, context }) => {
      const lead = await scopedLead(context, input.id);
      if (lead.convertedAt) throw new ORPCError("BAD_REQUEST", { message: "Esta lead já foi avançada." });
      const service = lead.service ?? "LUZ";
      const ownerId = await resolveOwner(context, lead.ownerId);
      const values: Details = { ...(lead.details ?? {}) };
      // A ficha da lead manda nos dados principais do cliente.
      values.name = lead.name;
      if (lead.nif) values.nif = lead.nif;
      if (lead.phone) values.contact = lead.phone;
      const { core, details: saleDetails, status, date } = splitSaleForm(service, values, await saleFormWithCustom(service));
      const clientId = await upsertSaleClient(context, core as { name: string; nif: string; phone: string }, ownerId, null);
      const number = await nextNumber(date);
      const [created] = await db
        .insert(salesTbl)
        .values({ clientId, sellerId: ownerId, date, status, supplier: SUPPLIER, service, details: saleDetails, total: 0, number })
        .returning();
      if (!created) throw new ORPCError("INTERNAL_SERVER_ERROR", { message: "Não foi possível criar a venda." });
      const sale = created;
      await logStatus(sale.id, "luz", status, null, context.user.id);
      if (service === "DUAL") await logStatus(sale.id, "gas", gasStatus(saleDetails), null, context.user.id);
      await notifySaleImmediate(sale.id);
      await db
        .update(leads)
        .set({ convertedClientId: clientId, convertedSaleId: sale.id, convertedAt: new Date() })
        .where(eq(leads.id, lead.id));
      return { ok: true, clientId, saleId: sale.id, number };
    }),
    /**
     * Reports feitos à venda enquanto a lead está em tratamento. Cada report
     * regista sozinho a data e a hora, o autor, o estado em que a venda ficou,
     * o que foi feito / o que falta, o próximo seguimento e os anexos.
     */
    reports: {
      /**
       * Todos os reports, do mais recente para o mais antigo: é a secção onde
       * fica o registo de tudo o que os comerciais vão escrevendo às leads.
       * O âmbito é o mesmo das leads (vendedor: as dele; chefe: as da equipa).
       */
      all: requireView("clientes-a-tratar")
        .input(
          z
            .object({
              kind: z.enum(LEAD_REPORT_KINDS).optional(),
              ownerId: z.number().optional(),
              q: z.string().trim().optional(),
              limit: z.number().min(1).max(1000).optional(),
            })
            .optional(),
        )
        .handler(async ({ input, context }) => {
          const own = scopeSeller(context);
          const teamScope = await scopeSellerIds(context);
          const conds: any[] = [];
          if (own) conds.push(eq(leads.ownerId, own));
          else if (teamScope) conds.push(inArray(leads.ownerId, teamScope.length ? teamScope : [-1]));
          if (input?.ownerId) conds.push(eq(leads.ownerId, input.ownerId));
          if (input?.kind) conds.push(eq(leadReports.kind, input.kind));
          const q = input?.q?.trim();
          if (q) {
            const term = `%${q}%`;
            conds.push(
              or(
                like(leadReports.note, term),
                like(leads.name, term),
                like(leadReports.authorName, term),
                like(leads.nif, term),
              )!,
            );
          }
          const rows = await db
            .select({
              id: leadReports.id,
              leadId: leadReports.leadId,
              kind: leadReports.kind,
              stage: leadReports.stage,
              problemType: leadReports.problemType,
              note: leadReports.note,
              followUp: leadReports.followUp,
              authorName: leadReports.authorName,
              authorId: leadReports.authorId,
              createdAt: leadReports.createdAt,
              leadName: leads.name,
              leadNif: leads.nif,
              leadService: leads.service,
              leadStage: leads.stage,
              leadConvertedAt: leads.convertedAt,
              leadConvertedSaleId: leads.convertedSaleId,
              ownerId: leads.ownerId,
              ownerName: employees.name,
            })
            .from(leadReports)
            .innerJoin(leads, eq(leads.id, leadReports.leadId))
            .leftJoin(employees, eq(employees.id, leads.ownerId))
            .where(conds.length ? and(...conds) : undefined)
            .orderBy(desc(leadReports.createdAt), desc(leadReports.id))
            .limit(input?.limit ?? 500);
          const ids = rows.map((r) => r.id);
          const docs = ids.length
            ? await db.select().from(leadDocuments).where(inArray(leadDocuments.reportId, ids))
            : [];
          return rows.map((r) => ({ ...r, documents: docs.filter((d) => d.reportId === r.id).sort((a, b) => b.id - a.id) }));
        }),
      list: requireView("clientes-a-tratar").input(z.object({ leadId: z.number() })).handler(async ({ input, context }) => {
        const lead = await scopedLead(context, input.leadId);
        const rows = await db.select().from(leadReports).where(eq(leadReports.leadId, lead.id)).orderBy(desc(leadReports.createdAt), desc(leadReports.id));
        const files = await db.select().from(leadDocuments).where(eq(leadDocuments.leadId, lead.id));
        return rows.map((r) => ({ ...r, documents: files.filter((d) => d.reportId === r.id).sort((a, b) => b.id - a.id) }));
      }),
      create: requireEdit("clientes-a-tratar").input(leadReportInput).handler(async ({ input, context }) => {
        const lead = await scopedLead(context, input.leadId);
        if (lead.convertedAt) throw new ORPCError("BAD_REQUEST", { message: "Esta lead já foi avançada — o report faz-se na venda." });
        const files = input.files ?? [];
        if (files.length > MAX_REPORT_FILES) {
          throw new ORPCError("BAD_REQUEST", { message: `Máximo ${MAX_REPORT_FILES} ficheiros por report.` });
        }
        // Valida todos os ficheiros antes de gravar o report: ou entra tudo, ou nada.
        const decoded = files.map((f) => ({ ...f, ...decodeLeadUpload(f.content, f.mime ?? "application/octet-stream") }));
        const who = context.user as { id?: string; name?: string | null; email?: string | null };
        const [row] = await db
          .insert(leadReports)
          .values({
            leadId: lead.id,
            kind: input.kind,
            stage: input.stage ?? lead.stage,
            problemType: input.kind === "problema" ? (input.problemType ?? "outro") : null,
            note: input.note,
            followUp: input.followUp || null,
            authorName: who.name?.trim() || who.email || null,
            authorId: who.id ?? null,
          })
          .returning();
        if (!row) throw new ORPCError("INTERNAL_SERVER_ERROR", { message: "Não foi possível gravar o report." });
        for (const f of decoded) {
          const filename = `${Date.now()}-${crypto.randomUUID()}.${leadFileExt(f.mime, f.name)}`;
          const path = writePublic("leads", filename, f.buf);
          await db.insert(leadDocuments).values({
            leadId: lead.id,
            reportId: row.id,
            kind: f.kind,
            name: f.name,
            path,
            size: f.buf.byteLength,
            mime: f.mime,
          });
        }
        // O estado da lead avança com o report, quando o comercial o pede.
        if (input.moveStage && input.stage && input.stage !== lead.stage) {
          await db.update(leads).set({ stage: input.stage }).where(eq(leads.id, lead.id));
        }
        const documents = await db.select().from(leadDocuments).where(eq(leadDocuments.reportId, row.id)).orderBy(desc(leadDocuments.id));
        return { ...row, documents };
      }),
      remove: requireEdit("clientes-a-tratar").input(z.object({ id: z.number() })).handler(async ({ input, context }) => {
        const [report] = await db.select().from(leadReports).where(eq(leadReports.id, input.id));
        if (!report) throw new ORPCError("NOT_FOUND", { message: "Report não encontrado." });
        await scopedLead(context, report.leadId);
        const files = await db.select({ path: leadDocuments.path }).from(leadDocuments).where(eq(leadDocuments.reportId, report.id));
        await db.delete(leadDocuments).where(eq(leadDocuments.reportId, report.id));
        await db.delete(leadReports).where(eq(leadReports.id, report.id));
        for (const f of files) removePublic(f.path);
        return { ok: true };
      }),
    },
    /** Anexos da lead: ficha de cliente, fatura, contrato assinado, CPE… */
    documents: {
      upload: requireEdit("clientes-a-tratar")
        .input(
          z.object({
            leadId: z.number(),
            name: z.string().min(1, "Indique o nome do documento."),
            content: z.string(),
            mime: z.string().nullable().optional(),
            kind: z.enum(LEAD_DOC_KINDS).default("outro"),
            notes: z.string().nullable().optional(),
            /** Quando o anexo pertence a um report. */
            reportId: z.number().nullable().optional(),
          }),
        )
        .handler(async ({ input, context }) => {
          const lead = await scopedLead(context, input.leadId);
          const { mime, buf } = decodeLeadUpload(input.content, input.mime ?? "application/octet-stream");
          const filename = `${Date.now()}-${crypto.randomUUID()}.${leadFileExt(mime, input.name)}`;
          const path = writePublic("leads", filename, buf);
          if (input.reportId != null) {
            const [rep] = await db.select({ id: leadReports.id }).from(leadReports).where(eq(leadReports.id, input.reportId));
            if (!rep) throw new ORPCError("NOT_FOUND", { message: "Report não encontrado." });
          }
          const [row] = await db
            .insert(leadDocuments)
            .values({
              leadId: lead.id,
              reportId: input.reportId ?? null,
              kind: input.kind,
              name: input.name,
              path,
              size: buf.byteLength,
              mime,
              notes: input.notes ?? null,
            })
            .returning();
          return row;
        }),
      remove: requireEdit("clientes-a-tratar").input(z.object({ id: z.number() })).handler(async ({ input, context }) => {
        const [doc] = await db.select().from(leadDocuments).where(eq(leadDocuments.id, input.id));
        if (!doc) throw new ORPCError("NOT_FOUND", { message: "Documento não encontrado." });
        await scopedLead(context, doc.leadId);
        await db.delete(leadDocuments).where(eq(leadDocuments.id, doc.id));
        removePublic(doc.path);
        return { ok: true };
      }),
    },
  },
  targets: {
    list: requireView("metas").input(z.object({ month: z.string() })).handler(async ({ input, context }) => {
      const own = scopeSeller(context);
      const sellers = await db
        .select()
        .from(employees)
        .where(own ? eq(employees.id, own) : undefined)
        .orderBy(employees.name)
        .then((rows) => (own ? rows : rows.filter((e) => activeInMonth(e, input.month))));
      const targets = await db.select().from(salesTargets).where(eq(salesTargets.month, input.month));
      const achieved = await db
        .select({ sellerId: salesTbl.sellerId, n: sql<number>`count(*)` })
        .from(salesTbl)
        .where(and(like(salesTbl.date, `${input.month}%`), inArray(salesTbl.status, COUNTED)))
        .groupBy(salesTbl.sellerId);
      return Promise.all(sellers.map(async (s) => {
        const t = targets.find((x) => x.sellerId === s.id)?.target ?? 0;
        const a = achieved.find((x) => x.sellerId === s.id);
        // Meta = nº de vendas "Em Fornecimento" no mês.
        const total = Number(a?.n ?? 0);
        return {
          sellerId: s.id,
          sellerName: s.name,
          photoUrl: localPhotoUrl(s.photoKey),
          commissionRate: s.commissionRate,
          target: t,
          achieved: total,
          orders: Number(a?.n ?? 0),
          progress: t > 0 ? total / t : 0,
          commission: (total * s.commissionRate) / 100,
        };
      }));
    }),
    set: requireEdit("metas")
      .input(z.object({ sellerId: z.number(), month: z.string(), target: z.number().min(0), commissionRate: z.number().min(0).max(100) }))
      .handler(async ({ input }) => {
        const [existing] = await db
          .select()
          .from(salesTargets)
          .where(and(eq(salesTargets.sellerId, input.sellerId), eq(salesTargets.month, input.month)));
        if (existing) {
          await db.update(salesTargets).set({ target: input.target }).where(eq(salesTargets.id, existing.id));
        } else {
          await db.insert(salesTargets).values({ sellerId: input.sellerId, month: input.month, target: input.target });
        }
        await db.update(employees).set({ commissionRate: input.commissionRate }).where(eq(employees.id, input.sellerId));
        return { ok: true };
      }),
  },
};
