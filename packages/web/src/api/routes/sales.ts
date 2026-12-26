import { assertOperatorEmployee, iberdrolaStaff, isOperatorDirector, operatorEmployeeId } from "../shared/operator-staff";
import { z } from "zod";
import { crmServiceScope, legacyMedem } from "../shared/crm-service-scope";
import { and, desc, eq, inArray, like, or, sql } from "drizzle-orm";
import { ORPCError } from "@orpc/server";
import {
  CORE_MAP,
  DEFAULT_SALE_STATUS,
  GOLD_LUZ_NOT_CONVERTED,
  GOLD_LUZ_STATUSES,
  GOLD_SALE_COUNTED,
  isGoldLuz,
  SALE_COUNTED,
  SALE_STATUS,
  SERVICE_LABELS,
  SUPPLIER,
  clientTypeFromNif,
  getSaleForm,
  getServiceLabels,
  validateDetails,
  withCustomSuppliers,
  type Details,
  type FieldDef,
} from "../shared/client-forms";
import { goldModule } from "../../shared/navigation";
import { requireView, requireEdit, requireRoles } from "../middleware/auth";
import { db } from "../database";
import { clients, goldCrmTables, goldLeadFiles, employees, leadDocuments, leadReports, leads, saleStatusHistory, sales as salesTbl, salesTargets, suppliers as supTbl, teamMemberships, teams, user } from "../database/schema";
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

/** Venda IBERDROLA: serviço + formulário completo (inclui nome/NIF/contacto do cliente). */
const saleFormInput = z.object({
  service: z.enum(SERVICE_LABELS as [string, ...string[]], { message: "Indique o serviço a aderir (LUZ, GÁS, DUAL ou SOLAR)." }),
  details: detailsSchema,
  /** Gestor do cliente / vendedor da venda (ignorado para vendedores: são sempre eles). */
  ownerId: z.number().nullable().optional(),
  /** Cliente já registado (opcional). Sem ele, procura-se pelo NIF ou cria-se um novo. */
  clientId: z.number().nullable().optional(),
});

/** Linha do Excel já convertida para os campos do formulário. */
const importRow = z.object({
  row: z.number(),
  service: saleFormInput.shape.service,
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

type Ctx = { role: string; employeeId: number | null; goldScoped?: boolean };
function scopeSeller(ctx: Ctx) {
  if (ctx.goldScoped) return isOperatorDirector(ctx.role) ? null : ctx.employeeId ?? -1;
  if (ctx.role === "vendedor") {
    if (!ctx.employeeId) throw new ORPCError("FORBIDDEN", { message: "A sua conta ainda não está associada a um vendedor. Peça ao administrador." });
    return ctx.employeeId;
  }
  return null;
}

/** Chefe de equipa: as vendas/clientes dele próprio e dos membros das equipas que chefia. */
async function scopeSellerIds(ctx: Ctx) {
  if (ctx.goldScoped) return null;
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

/** O mesmo âmbito das listagens, também usado nas consultas de leitura do assistente. */
export async function salesOwnerScope(ctx: Ctx, column: typeof salesTbl.sellerId | typeof clients.ownerId | typeof employees.id) {
  const own = scopeSeller(ctx);
  const team = await scopeSellerIds(ctx);
  return own ? eq(column, own) : team ? inArray(column, team.length ? team : [-1]) : undefined;
}

/**
 * As vendas so podem ser atribuidas a quem esta ativo. Suspensos e inativos
 * ficam de fora, tal como quem ja nao existe na tabela de funcionarios.
 */
async function assertActiveEmployee(id: number | null) {
  if (id == null) return;
  const [e] = await db.select({ status: employees.status, name: employees.name }).from(employees).where(and(iberdrolaStaff, eq(employees.id, id)));
  if (!e) throw new ORPCError("BAD_REQUEST", { message: "Vendedor nao encontrado." });
  if (e.status !== "ativo") {
    throw new ORPCError("BAD_REQUEST", {
      message: `${e.name} nao esta ativo (${e.status}) e nao pode registar vendas.`,
    });
  }
}

async function resolveOwner(ctx: Ctx, ownerId: number | null | undefined) {
  const own = scopeSeller(ctx);
  if (own) {
    await assertActiveEmployee(own);
    return own;
  }
  if (!ownerId) return null;
  await assertActiveEmployee(ownerId);
  return ownerId;
}

function createSales(tables: typeof goldCrmTables, gold: boolean) {
  const { clients, sales: salesTbl, salesTargets, saleStatusHistory, leads, leadReports, leadDocuments } = tables;
  const serviceLabels = getServiceLabels(gold);
  const serviceInput = z.enum(serviceLabels as [string, ...string[]], { message: `Indique um serviço disponível: ${serviceLabels.join(", ")}.` });
  const orderInput = saleFormInput.extend({ service: serviceInput });
  const crmLeadInput = leadInput.extend({ service: serviceInput });
  const supportedSale = crmServiceScope(gold, salesTbl.service);
  const supportedLead = crmServiceScope(gold, leads.service);
  const clientSale = and(sql`s.client_id = ${clients.id}`, crmServiceScope(gold, sql`s.service`));
  const supplier = gold ? "Gold Energy" : SUPPLIER;
  const modes = { clientes: "/clientes", vendas: "/vendas", "clientes-a-tratar": "/clientes-a-tratar", metas: "/metas" } as const;
  type SalesModule = keyof typeof modes;
  const operator = gold ? "goldenergy" : "iberdrola";
  const view = (key: SalesModule) => requireView(gold ? goldModule(modes[key]) : key).use(async ({ context, next }) =>
    next({ context: { goldScoped: gold, employeeId: gold ? await operatorEmployeeId(context.user.id, "goldenergy") : context.employeeId } }));
  const edit = (key: SalesModule) => {
    const module = gold ? goldModule(modes[key]) : key;
    return requireEdit(module).use(async ({ context, next }) => {
      if (gold && !context.permissions[module]?.view) throw new ORPCError("FORBIDDEN");
      const employeeId = gold ? await operatorEmployeeId(context.user.id, "goldenergy") : context.employeeId;
      if (gold && !isOperatorDirector(context.role) && !employeeId) throw new ORPCError("FORBIDDEN", { message: "Associe a conta a uma ficha ativa da Gold Energy." });
      return next({ context: { goldScoped: gold, employeeId } });
    });
  };
  const resolveCrmOwner = async (ctx: Ctx, ownerId: number | null | undefined) => {
    if (!gold) return resolveOwner(ctx, ownerId);
    const own = scopeSeller(ctx);
    if (own && ownerId != null && ownerId !== own) throw new ORPCError("FORBIDDEN");
    const assigned = own ?? ownerId;
    if (!assigned) throw new ORPCError("BAD_REQUEST", { message: "Escolha um funcionário da Gold Energy." });
    await assertOperatorEmployee("goldenergy", assigned, true);
    return assigned;
  };
  const goldScope = async (ctx: Ctx, column: typeof salesTbl.sellerId | typeof clients.ownerId | typeof employees.id) =>
    gold ? salesOwnerScope(ctx, column) : undefined;
  const clientWhere = async (ctx: Ctx, id: number) => and(eq(clients.id, id), await goldScope(ctx, clients.ownerId));
  const saleWhere = async (ctx: Ctx, id: number) => and(eq(salesTbl.id, id), supportedSale, await goldScope(ctx, salesTbl.sellerId));
  // Eliminar o cliente apagaria também as vendas históricas por cascata.
  async function assertClientsRemovable(ids: number[]) {
    if (!gold) return;
    const [archived] = await db.select({ id: salesTbl.id }).from(salesTbl)
      .where(and(inArray(salesTbl.clientId, ids), legacyMedem(salesTbl.service))).limit(1);
    if (archived) throw new ORPCError("BAD_REQUEST", { message: "Não é possível eliminar clientes com vendas arquivadas." });
  }
  const sendImmediate = (id: number) => gold ? undefined : notifySaleImmediate(id);
  async function storeAttachment(data: Omit<typeof leadDocuments.$inferInsert, "path">, buffer: Buffer) {
    if (!gold) {
      const filename = `${Date.now()}-${crypto.randomUUID()}.${leadFileExt(data.mime ?? "", data.name)}`;
      const [doc] = await db.insert(leadDocuments).values({ ...data, path: writePublic("leads", filename, buffer) }).returning();
      return doc;
    }
    return db.transaction(async (tx) => {
      const [doc] = await tx.insert(leadDocuments).values({ ...data, path: "" }).returning();
      await tx.insert(goldLeadFiles).values({ documentId: doc.id, content: buffer });
      return doc;
    });
  }

  /** Lead que o utilizador pode tratar (vendedor: só as dele; chefe: as da equipa). */
  async function scopedLead(ctx: Ctx, id: number) {
    const own = scopeSeller(ctx);
    const team = await scopeSellerIds(ctx);
    const [lead] = await db.select().from(leads).where(and(eq(leads.id, id), supportedLead));
    if (!lead) throw new ORPCError("NOT_FOUND", { message: "Lead não encontrada." });
    const denied = own ? lead.ownerId !== own : team && lead.ownerId != null && !team.includes(lead.ownerId);
    if (denied) throw new ORPCError("NOT_FOUND", { message: "Lead não encontrada." });
    return lead;
  }

  /**
   * Venda já registada com o mesmo CPE (luz) ou CUI (gás), a mais recente.
   * Se as duas tiverem número de contrato e forem diferentes, não é a mesma venda (cria-se uma nova).
   */
  async function findByMeter(details: Details) {
    const conds = [];
    if (typeof details.cpe === "string" && details.cpe) conds.push(sql`json_extract(${salesTbl.details}, '$.cpe') = ${details.cpe}`);
    if (typeof details.cui === "string" && details.cui) conds.push(sql`json_extract(${salesTbl.details}, '$.cui') = ${details.cui}`);
    if (!conds.length) return undefined;
    const rows = await db.select().from(salesTbl).where(and(or(...conds), supportedSale)).orderBy(desc(salesTbl.date), desc(salesTbl.id));
    const contract = contractKey(details.contractNumber);
    return rows.find((r) => {
      const other = contractKey(r.details?.contractNumber);
      return !contract || !other || contract === other;
    });
  }

  const saleStatus = z.enum(gold ? [...SALE_STATUS, ...GOLD_LUZ_STATUSES] : SALE_STATUS, { message: "Estado da venda inválido." });
  const COUNTED = gold ? GOLD_SALE_COUNTED : SALE_COUNTED;
  const countedSql = sql.join(COUNTED.map((s) => sql`${s}`), sql`, `);

  async function assertNifFree(nif: string, exceptId?: number) {
    const [dup] = await db.select({ id: clients.id, name: clients.name }).from(clients).where(eq(clients.nif, nif));
    if (dup && dup.id !== exceptId) throw new ORPCError("BAD_REQUEST", { message: `Já existe um cliente com o NIF ${nif}: ${dup.name}.` });
  }

  const salePrefix = gold ? "GE" : "IB";
  const formatNumber = (year: string, n: number) => `${salePrefix}-${year}-${String(n).padStart(4, "0")}`;
  async function nextNumber(date: string) {
    const year = date.slice(0, 4);
    const rows = await db.select({ number: salesTbl.number }).from(salesTbl)
      .where(or(like(salesTbl.number, `${salePrefix}-${year}-%`), gold ? undefined : like(salesTbl.number, `VD-${year}-%`)));
    const max = rows.reduce((m, r) => Math.max(m, Number(r.number.split("-")[2]) || 0), 0);
    return formatNumber(year, max + 1);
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
    const base = getSaleForm(service, gold);
    if (!base || isGoldLuz(service, gold)) return base;
    const custom = await db.select({ name: supTbl.name, scopes: supTbl.scopes }).from(supTbl);
    return base.map((f) => withCustomSuppliers(f, custom));
  }

  /** Valida o formulário da venda e separa os dados do cliente (nome, NIF, contacto) dos dados da venda. */
  function splitSaleForm(service: string, details: Details, customForm?: FieldDef[] | null, previous?: { service: string | null; status: string; details: Details | null; date: string }) {
    const form = customForm ?? getSaleForm(service, gold);
    if (!form) throw new ORPCError("BAD_REQUEST", { message: "Serviço inválido." });
    const values: Details = { ...details };
    const goldLuz = isGoldLuz(service, gold);
    const previousLuz = goldLuz && previous?.service === service ? previous : undefined;
    if (goldLuz) {
      for (const key of Object.keys(CORE_MAP)) values[key] = typeof values[key] === "string" ? values[key].trim() : null;
      if (previousLuz && values.saleStatus === previousLuz.status) delete values.saleStatus;
      const date = values.signatureDate;
      if (date != null && date !== "" && (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date)) {
        throw new ORPCError("BAD_REQUEST", { message: 'Data inválida em "Data do Contrato".' });
      }
    }
    // Leads W2L só precisam de nome, NIF e contacto — o resto é opcional.
    if (goldLuz || values.w2l !== true) {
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
    if (!gold) allowed.add("amigo");
    // A caixa W2L também vive ao lado do campo de campanha.
    if (!goldLuz) allowed.add("w2l");
    // Data para a chamada (W2L) — campo livre, não faz parte do formulário.
    if (!goldLuz) allowed.add("w2lCallDate");
    // Flag que indica que a lead W2L já foi avançada para Vendas.
    if (!goldLuz) allowed.add("w2lAdvanced");
    // Motivo livre do KO (aparece só quando o Estado VTV é KO); mantém-se em qualquer serviço.
    if (!goldLuz) allowed.add("koReason");
    for (const k of Object.keys(values)) if (!allowed.has(k)) delete values[k];
    if (typeof values.amigo !== "boolean") delete values.amigo;
    if (typeof values.w2l !== "boolean") delete values.w2l;
    // Se W2L não está ativo, limpa os campos da leed
    if (!values.w2l) { delete values.leedNumber; delete values.leedCreatedAt; delete values.leedStatus; delete values.w2lCallDate; delete values.w2lAdvanced; }
    const statuses = goldLuz ? GOLD_LUZ_STATUSES : SALE_STATUS;
    const status = typeof values.saleStatus === "string" && statuses.includes(values.saleStatus) ? values.saleStatus
      : goldLuz ? previousLuz?.status ?? GOLD_LUZ_NOT_CONVERTED : DEFAULT_SALE_STATUS;
    values.saleStatus = status;
    if (service === "DUAL") {
      const g = values.saleStatusGas;
      values.saleStatusGas = typeof g === "string" && SALE_STATUS.includes(g) ? g : DEFAULT_SALE_STATUS;
    }
    const sig = values.signatureDate;
    const date = typeof sig === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sig) ? sig : previousLuz?.date ?? new Date().toISOString().slice(0, 10);
    // Preserva campos históricos que já não estão disponíveis no formulário.
    if (previousLuz?.details) for (const [key, value] of Object.entries(previousLuz.details)) {
      if (!allowed.has(key) && !Object.hasOwn(CORE_MAP, key)) values[key] = value;
    }
    return { core: { name: core.name, nif: core.nif, phone: core.contact }, details: values, status, date };
  }

  /** Encontra (por id ou NIF) ou cria o cliente da venda e atualiza os dados principais. */
  async function upsertSaleClient(ctx: Ctx, core: { name: string; nif: string; phone: string }, ownerId: number | null, clientId?: number | null) {
    let existing = clientId ? (await db.select().from(clients).where(eq(clients.id, clientId)))[0] : undefined;
    if (clientId && !existing) throw new ORPCError("BAD_REQUEST", { message: "Cliente não encontrado." });
    if (!existing) existing = (await db.select().from(clients).where(eq(clients.nif, core.nif)))[0];
    if (existing) {
      const own = scopeSeller(ctx);
      if (own && (gold || existing.ownerId) && existing.ownerId !== own) {
        throw new ORPCError("FORBIDDEN", { message: "Não tem acesso a este cliente." });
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

  const procedures = {

    clients: {
      list: view("clientes").handler(async ({ context }) => {
        const scope = await salesOwnerScope(context, clients.ownerId);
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
            saleCount: sql<number>`(select count(*) from ${salesTbl} as s where ${clientSale})`,
            activeCount: sql<number>`(select count(*) from ${salesTbl} as s where ${clientSale} and s.status in (${countedSql}))`,
            lastSale: sql<string | null>`(select max(s.date) from ${salesTbl} as s where ${clientSale})`,
            /** Meses (YYYY-MM) com vendas deste cliente e vendedores dessas vendas, para os filtros. */
            saleMonths: sql<string | null>`(select group_concat(distinct substr(s.date, 1, 7)) from ${salesTbl} as s where ${clientSale})`,
            saleSellers: sql<string | null>`(select group_concat(distinct s.seller_id) from ${salesTbl} as s where ${clientSale})`,
          })
          .from(clients)
          .leftJoin(employees, eq(employees.id, clients.ownerId))
          .where(scope)
          .orderBy(clients.name);
      }),
      create: edit("clientes").input(clientInput).handler(async ({ input, context }) => {
        const ownerId = await resolveCrmOwner(context, input.ownerId);
        await assertNifFree(input.nif);
        const [row] = await db
          .insert(clients)
          .values({ name: input.name, phone: input.phone, nif: input.nif, type: clientTypeFromNif(input.nif), ownerId })
          .returning();
        return row;
      }),
      update: edit("clientes").input(clientInput.extend({ id: z.number() })).handler(async ({ input, context }) => {
        const own = scopeSeller(context);
        const [c] = await db.select().from(clients).where(await clientWhere(context, input.id));
        if (!c || (own && c.ownerId !== own)) throw new ORPCError("NOT_FOUND", { message: "Cliente não encontrado." });
        await assertNifFree(input.nif, input.id);
        const ownerId = await resolveCrmOwner(context, input.ownerId);
        await db
          .update(clients)
          .set({ name: input.name, phone: input.phone, nif: input.nif, type: clientTypeFromNif(input.nif), ownerId })
          .where(eq(clients.id, input.id));
        return { ok: true };
      }),
      remove: edit("clientes").input(z.object({ id: z.number() })).handler(async ({ input, context }) => {
        if (gold && await goldScope(context, clients.ownerId)) throw new ORPCError("FORBIDDEN");
        await assertClientsRemovable([input.id]);
        await db.delete(clients).where(eq(clients.id, input.id));
        return { ok: true };
      }),
      /** Elimina vários clientes de uma vez (as vendas destes clientes também são eliminadas). */
      removeMany: edit("clientes").input(z.object({ ids: z.array(z.number()).min(1).max(2000) })).handler(async ({ input, context }) => {
        if (gold && await goldScope(context, clients.ownerId)) throw new ORPCError("FORBIDDEN");
        const ids = [...new Set(input.ids)];
        await assertClientsRemovable(ids);
        await db.delete(clients).where(inArray(clients.id, ids));
        return { ok: true, count: ids.length };
      }),
    },
    orders: {
      list: view("vendas").handler(async ({ context }) => {
        const scope = await salesOwnerScope(context, salesTbl.sellerId);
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
          .where(and(scope, supportedSale))
          .orderBy(desc(salesTbl.date), desc(salesTbl.id));
      }),
      /** Nova venda IBERDROLA: grava o formulário completo; o cliente é reutilizado (id ou NIF) ou criado. */
      create: edit("vendas").input(orderInput).handler(async ({ input, context }) => {
        const ownerId = await resolveCrmOwner(context, input.ownerId);
        const { core, details, status, date } = splitSaleForm(input.service, input.details, await saleFormWithCustom(input.service));
        const sellerId = ownerId ?? null;
        const clientId = await upsertSaleClient(context, core, sellerId, input.clientId);
        const number = await nextNumber(date);
        const [row] = await db
          .insert(salesTbl)
          .values({ clientId, sellerId, date, status, supplier, service: input.service, details, total: 0, number })
          .returning();
        await logStatus(row.id, "luz", status, null, context.user.id);
        if (input.service === "DUAL") await logStatus(row.id, "gas", gasStatus(details), null, context.user.id);
        await sendImmediate(row.id);
        return row;
      }),
      update: edit("vendas").input(orderInput.extend({ id: z.number() })).handler(async ({ input, context }) => {
        const own = scopeSeller(context);
        const where = gold ? await saleWhere(context, input.id) : own ? and(eq(salesTbl.id, input.id), eq(salesTbl.sellerId, own)) : eq(salesTbl.id, input.id);
        const [existing] = await db.select().from(salesTbl).where(where);
        if (!existing) throw new ORPCError("NOT_FOUND", { message: "Venda não encontrada" });
        const ownerId = await resolveCrmOwner(context, input.ownerId);
        const { core, details, status, date } = splitSaleForm(input.service, input.details, await saleFormWithCustom(input.service), existing);
        // Os dados principais do cliente editados na venda atualizam a ficha do cliente.
        const [c] = await db.select().from(clients).where(eq(clients.id, existing.clientId));
        if (c) {
          if (gold) {
            const scope = await goldScope(context, clients.ownerId);
            if (scope && !(await db.select({ id: clients.id }).from(clients).where(await clientWhere(context, c.id)))[0]) throw new ORPCError("FORBIDDEN");
          }
          if (c.nif !== core.nif) await assertNifFree(core.nif, c.id);
          await db.update(clients).set({ ...core, type: clientTypeFromNif(core.nif) }).where(eq(clients.id, c.id));
        }
        await db.update(salesTbl).set({ service: input.service, details, status, date, sellerId: ownerId }).where(eq(salesTbl.id, input.id));
        await logStatus(input.id, "luz", status, existing.status, context.user.id);
        if (input.service === "DUAL") await logStatus(input.id, "gas", gasStatus(details), gasStatus(existing.details), context.user.id);
        await sendImmediate(input.id);
        return { ok: true };
      }),
      setStatus: edit("vendas")
        .input(z.object({ id: z.number(), status: saleStatus, energy: z.enum(["luz", "gas"]).optional() }))
        .handler(async ({ input, context }) => {
          const own = scopeSeller(context);
          const where = gold ? await saleWhere(context, input.id) : own ? and(eq(salesTbl.id, input.id), eq(salesTbl.sellerId, own)) : eq(salesTbl.id, input.id);
          const [sale] = await db.select({ details: salesTbl.details, service: salesTbl.service, status: salesTbl.status }).from(salesTbl).where(where);
          if (!sale) throw new ORPCError("NOT_FOUND", { message: "Venda não encontrada" });
          const statuses = isGoldLuz(sale.service, gold) ? GOLD_LUZ_STATUSES : SALE_STATUS;
          if (!statuses.includes(input.status)) throw new ORPCError("BAD_REQUEST", { message: "Estado inválido para este serviço." });
          if (input.energy === "gas") {
            if (sale.service !== "DUAL") throw new ORPCError("BAD_REQUEST", { message: "Só as vendas DUAL têm estado do gás." });
            await db.update(salesTbl).set({ details: { ...sale.details, saleStatusGas: input.status } }).where(where);
            await logStatus(input.id, "gas", input.status, gasStatus(sale.details), context.user.id);
            await sendImmediate(input.id);
            return { ok: true };
          }
          await db.update(salesTbl).set({ status: input.status, details: { ...sale.details, saleStatus: input.status } }).where(where);
          await logStatus(input.id, "luz", input.status, sale.status, context.user.id);
          await sendImmediate(input.id);
          return { ok: true };
        }),
      /**
       * Liga/desliga os alertas (Vendas Críticas / Estado VTV) desta venda.
       * Só administradores, diretores e backoffice. O comercial pára de receber alertas da venda.
       */
      toggleAlerts: (gold ? edit("vendas") : requireRoles("admin", "diretor", "backoffice"))
        .input(z.object({ id: z.number(), disabled: z.boolean() }))
        .handler(async ({ input, context }) => {
          const [row] = await db.update(salesTbl).set({ alertsDisabled: input.disabled }).where(await saleWhere(context, input.id)).returning({ id: salesTbl.id, alertsDisabled: salesTbl.alertsDisabled });
          if (!row) throw new ORPCError("NOT_FOUND", { message: "Venda não encontrada" });
          return { ok: true, disabled: row.alertsDisabled };
        }),
      /**
       * Caixa do comercial: marca a venda como "tratável agora". Ao ativar, notifica
       * os administradores/diretores. O comercial só pode marcar as suas próprias vendas.
       */
      setReady: (gold ? edit("vendas") : view("vendas"))
        .input(z.object({ id: z.number(), ready: z.boolean() }))
        .handler(async ({ input, context }) => {
          const privileged = ["admin", "diretor", "backoffice"].includes(context.role);
          const own = scopeSeller(context);
          const where = gold ? await saleWhere(context, input.id) : privileged ? eq(salesTbl.id, input.id) : own ? and(eq(salesTbl.id, input.id), eq(salesTbl.sellerId, own)) : undefined;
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
          if (!gold && input.ready && !sale.ready) await notifyAdminsSaleReady(input.id, sale.sellerName);
          return { ok: true, ready: row.ready };
        }),
      /** Histórico de estados de uma venda (mais recente primeiro). */
      history: view("vendas").input(z.object({ id: z.number() })).handler(async ({ input, context }) => {
        const own = scopeSeller(context);
        const [sale] = await db.select({ id: salesTbl.id }).from(salesTbl).where(gold ? await saleWhere(context, input.id) : own ? and(eq(salesTbl.id, input.id), eq(salesTbl.sellerId, own)) : eq(salesTbl.id, input.id));
        if (!sale) throw new ORPCError("NOT_FOUND", { message: "Venda não encontrada" });
        return db
          .select({ id: saleStatusHistory.id, energy: saleStatusHistory.energy, status: saleStatusHistory.status, changedOn: saleStatusHistory.changedOn, changedBy: saleStatusHistory.changedBy, userName: user.name })
          .from(saleStatusHistory)
          .leftJoin(user, eq(user.id, saleStatusHistory.changedBy))
          .where(eq(saleStatusHistory.saleId, input.id))
          .orderBy(desc(saleStatusHistory.changedOn), desc(saleStatusHistory.id));
      }),
      /** Corrige a data de uma mudança de estado (só admin), por ex. quando o estado foi atualizado com atraso. */
      setHistoryDate: edit("vendas")
        .input(z.object({ id: z.number(), changedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida.") }))
        .handler(async ({ input, context }) => {
          if (gold && context.role !== "admin") throw new ORPCError("FORBIDDEN");
          if (input.changedOn > todayLisbon()) throw new ORPCError("BAD_REQUEST", { message: "A data não pode ser no futuro." });
          if (gold) {
            const [row] = await db.select({ saleId: saleStatusHistory.saleId }).from(saleStatusHistory)
              .innerJoin(salesTbl, eq(salesTbl.id, saleStatusHistory.saleId))
              .where(and(eq(saleStatusHistory.id, input.id), supportedSale));
            if (!row) throw new ORPCError("NOT_FOUND");
          }
          await db.update(saleStatusHistory).set({ changedOn: input.changedOn }).where(eq(saleStatusHistory.id, input.id));
          return { ok: true };
        }),
      remove: edit("vendas").input(z.object({ id: z.number() })).handler(async ({ input, context }) => {
        if (gold) {
          const rows = await db.delete(salesTbl).where(await saleWhere(context, input.id)).returning({ id: salesTbl.id });
          if (!rows.length) throw new ORPCError("NOT_FOUND");
        } else await db.delete(salesTbl).where(eq(salesTbl.id, input.id));
        return { ok: true };
      }),
      /**
       * Importação do Excel (só admin), em blocos de até 200 linhas.
       * Se já existir uma venda com o mesmo CPE ou CUI (e sem número de contrato diferente), essa venda é atualizada com os dados do Excel; senão cria-se uma venda nova.
       * O cliente é o que já existe com o mesmo NIF (sem alterar os dados) ou é criado.
       */
      importMany: edit("vendas").input(z.object({ rows: z.array(importRow).min(1).max(200) })).handler(async ({ input, context }) => {
        if (gold && context.role !== "admin") throw new ORPCError("FORBIDDEN");
        const activeSellers = await db.select({ id: employees.id, name: employees.name }).from(employees).where(and(eq(employees.operator, operator), eq(employees.status, "ativo")));
        const counters = new Map<string, number>();
        const today = todayLisbon();
        const results: { row: number; ok: boolean; error?: string; number?: string; newClient?: boolean; updated?: boolean }[] = [];
        for (const r of input.rows) {
          try {
            const seller = activeSellers.find((s) => s.id === r.sellerId);
            if (!seller) throw new ORPCError("BAD_REQUEST", { message: "Vendedor não encontrado ou não está ativo." });
            if (r.statusDate && r.statusDate > today) throw new ORPCError("BAD_REQUEST", { message: "A data do estado não pode ser no futuro." });
            if (!serviceLabels.includes(r.service)) throw new ORPCError("BAD_REQUEST", { message: `Serviço "${r.service}" indisponível para este operador.` });
            const existing = await findByMeter(r.details);
            const service = existing && r.serviceAuto && existing.service ? existing.service : r.service;
            // Numa venda existente, os valores do Excel substituem os atuais; o que não veio no Excel mantém-se.
            let raw: Details = r.details;
            if (existing) {
              const defaulted = new Set(r.defaulted ?? []);
              raw = { ...existing.details };
              if (isGoldLuz(service, gold) && existing.service === service) raw.saleStatus = existing.status;
              for (const [k, v] of Object.entries(r.details)) if (!(defaulted.has(k) && raw[k] != null && raw[k] !== "")) raw[k] = v;
            }
            const { core, details, status, date: formDate } = splitSaleForm(service, raw, await saleFormWithCustom(service), existing);
            const date = existing && !details.signatureDate ? existing.date : formDate;
            const [found] = await db.select({ id: clients.id }).from(clients).where(eq(clients.nif, core.nif));
            const clientId = found?.id ?? (await db.insert(clients).values({ ...core, type: clientTypeFromNif(core.nif), ownerId: r.sellerId }).returning())[0].id;

            if (existing) {
              const sellerId = r.sellerDefault && activeSellers.some((s) => s.id === existing.sellerId) ? existing.sellerId : r.sellerId;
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
            const number = formatNumber(year, n);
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
      removeMany: edit("vendas").input(z.object({ ids: z.array(z.number()).min(1).max(2000) })).handler(async ({ input, context }) => {
        if (gold && context.role !== "admin") throw new ORPCError("FORBIDDEN");
        const ids = [...new Set(input.ids)];
        if (gold) {
          const removed = await db.delete(salesTbl).where(and(inArray(salesTbl.id, ids), supportedSale)).returning({ id: salesTbl.id });
          return { ok: true, count: removed.length };
        }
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
      list: view("clientes-a-tratar").handler(async ({ context }) => {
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
          .where(and(sql`${leads.convertedAt} is null`, scope, supportedLead))
          .orderBy(desc(leads.createdAt), desc(leads.id));
      }),
      /** Ficha completa de uma lead (com os anexos). */
      get: view("clientes-a-tratar").input(z.object({ id: z.number() })).handler(async ({ input, context }) => {
        const lead = await scopedLead(context, input.id);
        const documents = await db.select().from(leadDocuments).where(eq(leadDocuments.leadId, lead.id)).orderBy(desc(leadDocuments.id));
        return { ...lead, documents };
      }),
      create: edit("clientes-a-tratar").input(crmLeadInput).handler(async ({ input, context }) => {
        const ownerId = await resolveCrmOwner(context, input.ownerId);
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
      update: edit("clientes-a-tratar")
        .input(crmLeadInput.extend({ id: z.number() }))
        .handler(async ({ input, context }) => {
          const lead = await scopedLead(context, input.id);
          const ownerId = scopeSeller(context) ? lead.ownerId : await resolveCrmOwner(context, input.ownerId);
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
      remove: edit("clientes-a-tratar").input(z.object({ id: z.number() })).handler(async ({ input, context }) => {
        const lead = await scopedLead(context, input.id);
        const files = await db.select({ path: leadDocuments.path }).from(leadDocuments).where(eq(leadDocuments.leadId, lead.id));
        await db.delete(leadDocuments).where(eq(leadDocuments.leadId, lead.id));
        await db.delete(leads).where(eq(leads.id, lead.id));
        if (!gold) for (const f of files) removePublic(f.path);
        return { ok: true };
      }),
      /**
       * Avançar: a lead passa a cliente e a venda é criada com os dados já
       * recolhidos. Se faltar algum campo obrigatório da venda, a conversão é
       * recusada com a indicação do que falta — nada fica a meio.
       */
      advance: edit("clientes-a-tratar").input(z.object({ id: z.number() })).handler(async ({ input, context }) => {
        const lead = await scopedLead(context, input.id);
        if (lead.convertedAt) throw new ORPCError("BAD_REQUEST", { message: "Esta lead já foi avançada." });
        const service = lead.service ?? "LUZ";
        const ownerId = await resolveCrmOwner(context, lead.ownerId);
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
          .values({ clientId, sellerId: ownerId, date, status, supplier, service, details: saleDetails, total: 0, number })
          .returning();
        if (!created) throw new ORPCError("INTERNAL_SERVER_ERROR", { message: "Não foi possível criar a venda." });
        const sale = created;
        await logStatus(sale.id, "luz", status, null, context.user.id);
        if (service === "DUAL") await logStatus(sale.id, "gas", gasStatus(saleDetails), null, context.user.id);
        await sendImmediate(sale.id);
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
        all: view("clientes-a-tratar")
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
            const conds: any[] = supportedLead ? [supportedLead] : [];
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
        list: view("clientes-a-tratar").input(z.object({ leadId: z.number() })).handler(async ({ input, context }) => {
          const lead = await scopedLead(context, input.leadId);
          const rows = await db.select().from(leadReports).where(eq(leadReports.leadId, lead.id)).orderBy(desc(leadReports.createdAt), desc(leadReports.id));
          const files = await db.select().from(leadDocuments).where(eq(leadDocuments.leadId, lead.id));
          return rows.map((r) => ({ ...r, documents: files.filter((d) => d.reportId === r.id).sort((a, b) => b.id - a.id) }));
        }),
        create: edit("clientes-a-tratar").input(leadReportInput).handler(async ({ input, context }) => {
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
            await storeAttachment({
              leadId: lead.id,
              reportId: row.id,
              kind: f.kind,
              name: f.name,
              size: f.buf.byteLength,
              mime: f.mime,
            }, f.buf);
          }
          // O estado da lead avança com o report, quando o comercial o pede.
          if (input.moveStage && input.stage && input.stage !== lead.stage) {
            await db.update(leads).set({ stage: input.stage }).where(eq(leads.id, lead.id));
          }
          const documents = await db.select().from(leadDocuments).where(eq(leadDocuments.reportId, row.id)).orderBy(desc(leadDocuments.id));
          return { ...row, documents };
        }),
        remove: edit("clientes-a-tratar").input(z.object({ id: z.number() })).handler(async ({ input, context }) => {
          const [report] = await db.select().from(leadReports).where(eq(leadReports.id, input.id));
          if (!report) throw new ORPCError("NOT_FOUND", { message: "Report não encontrado." });
          await scopedLead(context, report.leadId);
          const files = await db.select({ path: leadDocuments.path }).from(leadDocuments).where(eq(leadDocuments.reportId, report.id));
          await db.delete(leadDocuments).where(eq(leadDocuments.reportId, report.id));
          await db.delete(leadReports).where(eq(leadReports.id, report.id));
          if (!gold) for (const f of files) removePublic(f.path);
          return { ok: true };
        }),
      },
      /** Anexos da lead: ficha de cliente, fatura, contrato assinado, CPE… */
      documents: {
        upload: edit("clientes-a-tratar")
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
            if (input.reportId != null) {
              const [rep] = await db.select({ id: leadReports.id }).from(leadReports).where(and(eq(leadReports.id, input.reportId), gold ? eq(leadReports.leadId, lead.id) : undefined));
              if (!rep) throw new ORPCError("NOT_FOUND", { message: "Report não encontrado." });
            }
            const row = await storeAttachment({
              leadId: lead.id,
              reportId: input.reportId ?? null,
              kind: input.kind,
              name: input.name,
              size: buf.byteLength,
              mime,
              notes: input.notes ?? null,
            }, buf);
            return row;
          }),
        remove: edit("clientes-a-tratar").input(z.object({ id: z.number() })).handler(async ({ input, context }) => {
          const [doc] = await db.select().from(leadDocuments).where(eq(leadDocuments.id, input.id));
          if (!doc) throw new ORPCError("NOT_FOUND", { message: "Documento não encontrado." });
          await scopedLead(context, doc.leadId);
          await db.delete(leadDocuments).where(eq(leadDocuments.id, doc.id));
          if (!gold) removePublic(doc.path);
          return { ok: true };
        }),
      },
    },
    targets: {
      list: view("metas").input(z.object({ month: z.string() })).handler(async ({ input, context }) => {
        const own = scopeSeller(context);
        const sellers = await db
          .select()
          .from(employees)
          .where(and(eq(employees.operator, operator), gold ? await goldScope(context, employees.id) : own ? eq(employees.id, own) : undefined))
          .orderBy(employees.name)
          .then((rows) => (own ? rows : rows.filter((e) => activeInMonth(e, input.month))));
        const targets = await db.select().from(salesTargets).where(eq(salesTargets.month, input.month));
        const achieved = await db
          .select({ sellerId: salesTbl.sellerId, n: sql<number>`count(*)` })
          .from(salesTbl)
          .where(and(like(salesTbl.date, `${input.month}%`), inArray(salesTbl.status, COUNTED), supportedSale))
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
            commissionRate: gold ? 0 : s.commissionRate,
            target: t,
            achieved: total,
            orders: Number(a?.n ?? 0),
            progress: t > 0 ? total / t : 0,
            commission: gold ? 0 : (total * s.commissionRate) / 100,
          };
        }));
      }),
      set: edit("metas")
        .input(z.object({ sellerId: z.number(), month: z.string(), target: z.number().min(0), commissionRate: z.number().min(0).max(100) }))
        .handler(async ({ input, context }) => {
          if (gold && await goldScope(context, employees.id) && !(await db.select({ id: employees.id }).from(employees).where(and(eq(employees.id, input.sellerId), await goldScope(context, employees.id))))[0]) throw new ORPCError("FORBIDDEN");
          await assertOperatorEmployee(operator, input.sellerId);
          const [existing] = await db
            .select()
            .from(salesTargets)
            .where(and(eq(salesTargets.sellerId, input.sellerId), eq(salesTargets.month, input.month)));
          if (existing) {
            await db.update(salesTargets).set({ target: input.target }).where(eq(salesTargets.id, existing.id));
          } else {
            await db.insert(salesTargets).values({ sellerId: input.sellerId, month: input.month, target: input.target });
          }
          if (!gold) await db.update(employees).set({ commissionRate: input.commissionRate }).where(eq(employees.id, input.sellerId));
          return { ok: true };
        }),
    },
  };
  const download = view("clientes-a-tratar").input(z.object({ id: z.number().int().positive() })).handler(async ({ input, context }) => {
    const [doc] = await db.select().from(leadDocuments).where(eq(leadDocuments.id, input.id));
    if (!doc) throw new ORPCError("NOT_FOUND");
    await scopedLead(context, doc.leadId);
    const [file] = await db.select().from(goldLeadFiles).where(eq(goldLeadFiles.documentId, doc.id));
    if (!file) throw new ORPCError("NOT_FOUND");
    return new File([new Uint8Array(file.content)], doc.name, { type: "application/octet-stream" });
  });
  return { procedures, download };
}

export const sales = createSales({ clients, sales: salesTbl, salesTargets, saleStatusHistory, leads, leadReports, leadDocuments }, false).procedures;
const gold = createSales(goldCrmTables, true);
export const goldSales = { ...gold.procedures, download: gold.download };
