import { assertOperatorEmployee, isOperatorDirector, operatorEmployeeId } from "../shared/operator-staff";
import { ORPCError } from "@orpc/server";
import { and, asc, count, desc, eq, gte, lt, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { COMMERCIAL_BRANDS, COMMERCIAL_STATUSES, commercialModule, type CommercialBrand, type CommercialTab } from "../../shared/commercial-areas";
import { db } from "../database";
import { commercialClients as clients, commercialSales as sales, employees } from "../database/schema";
import { authed, type Permissions, type Role } from "../middleware/auth";

const brandField = z.enum(COMMERCIAL_BRANDS);
const id = z.string().uuid();
const sellerId = z.number().int().positive();
const date = z.string().date();
const status = z.enum(COMMERCIAL_STATUSES);
const scope = z.object({ brand: brandField });
const person = z.object({ sellerId, name: z.string().trim().min(1).max(160), phone: z.string().trim().max(40) });
const order = z.object({ sellerId, clientId: id, date, status, product: z.string().trim().min(1).max(160) });
const page = z.number().int().nonnegative().max(10000).default(0);
const filters = scope.extend({ from: date.optional(), to: date.optional(), status: status.optional(), sellerId: sellerId.optional(), product: z.string().trim().max(160).optional(), page });
const size = 50;

type Access = { permissions: Permissions; role: Role; employeeId: number | null };
function check(context: Access, brand: CommercialBrand, tab: CommercialTab, edit = false) {
  const grant = context.permissions[commercialModule(brand, tab)];
  if (!grant?.view || (edit && !grant.edit)) throw new ORPCError("FORBIDDEN");
}
const all = (context: Access) => isOperatorDirector(context.role);
const operatorAccess = async <T extends Access & { user: { id: string } }>(context: T, brand: CommercialBrand) => ({
  ...context, employeeId: all(context) ? null : await operatorEmployeeId(context.user.id, brand),
});
const own = (context: Access) => context.employeeId ?? -1;
const clientsScope = (context: Access, brand: CommercialBrand) => and(eq(clients.brand, brand), all(context) ? undefined : eq(clients.ownerId, own(context)));
const salesScope = (context: Access, brand: CommercialBrand) => and(eq(sales.brand, brand), all(context) ? undefined : eq(sales.sellerId, own(context)));
const notFound = () => new ORPCError("NOT_FOUND", { message: "Registo não encontrado." });
async function validateSeller(context: Access, brand: CommercialBrand, target: number) {
  if (!all(context) && own(context) !== target) throw new ORPCError("FORBIDDEN");
  await assertOperatorEmployee(brand, target, true);
}

function salesList(tab: "vendas" | "filtragem") {
  return authed.input(filters).handler(async ({ input, context }) => {
    check(context, input.brand, tab);
    if (input.from && input.to && input.from > input.to) throw new ORPCError("BAD_REQUEST", { message: "A data inicial deve anteceder a final." });
    const access = await operatorAccess(context, input.brand);
    const rows = await db.select({ id: sales.id, clientId: sales.clientId, client: clients.name, sellerId: sales.sellerId, seller: employees.name, date: sales.date, product: sales.product, status: sales.status })
      .from(sales).innerJoin(clients, and(eq(sales.brand, clients.brand), eq(sales.clientId, clients.id)))
      .innerJoin(employees, eq(sales.sellerId, employees.id))
      .where(and(salesScope(access, input.brand), input.from ? gte(sales.date, input.from) : undefined,
        input.to ? lte(sales.date, input.to) : undefined, input.status ? eq(sales.status, input.status) : undefined,
        input.sellerId ? eq(sales.sellerId, input.sellerId) : undefined,
        input.product ? sql`instr(lower(${sales.product}), lower(${input.product})) > 0` : undefined))
      .orderBy(desc(sales.date), desc(sales.id)).limit(size + 1).offset(input.page * size);
    return { rows: rows.slice(0, size), more: rows.length > size };
  });
}

export const commercialAreas = {
  employees: authed.input(scope.extend({ tab: z.enum(["clientes", "vendas", "filtragem"]) })).handler(async ({ input, context }) => {
    check(context, input.brand, input.tab);
    const access = await operatorAccess(context, input.brand);
    return db.select({ id: employees.id, name: employees.name }).from(employees)
      .where(and(eq(employees.operator, input.brand), eq(employees.status, "ativo"), all(access) ? undefined : eq(employees.id, own(access)))).orderBy(asc(employees.name));
  }),
  clients: {
    list: authed.input(scope.extend({ page, search: z.string().trim().max(160).default("") })).handler(async ({ input, context }) => {
      check(context, input.brand, "clientes");
      const access = await operatorAccess(context, input.brand);
      const rows = await db.select({ id: clients.id, name: clients.name, phone: clients.phone, sellerId: clients.ownerId, seller: employees.name })
        .from(clients).innerJoin(employees, eq(clients.ownerId, employees.id)).where(and(clientsScope(access, input.brand),
          input.search ? sql`instr(lower(${clients.name}), lower(${input.search})) > 0` : undefined))
        .orderBy(asc(clients.name), asc(clients.id)).limit(size + 1).offset(input.page * size);
      return { rows: rows.slice(0, size), more: rows.length > size };
    }),
    save: authed.input(scope.merge(person).extend({ id: id.optional() })).handler(async ({ input, context }) => {
      check(context, input.brand, "clientes", true);
      const access = await operatorAccess(context, input.brand);
      await validateSeller(access, input.brand, input.sellerId);
      const values = { name: input.name, phone: input.phone, ownerId: input.sellerId };
      if (!input.id) {
        const created = crypto.randomUUID();
        await db.insert(clients).values({ ...values, id: created, brand: input.brand });
        return { id: created };
      }
      const [updated] = await db.update(clients).set(values).where(and(clientsScope(access, input.brand), eq(clients.id, input.id))).returning({ id: clients.id });
      if (!updated) throw notFound();
      return updated;
    }),
  },
  clientOptions: authed.input(scope.extend({ search: z.string().trim().max(160).default(""), selected: id.optional() })).handler(async ({ context, input }) => {
    check(context, input.brand, "vendas", true);
    const access = await operatorAccess(context, input.brand);
    return db.select({ id: clients.id, name: clients.name }).from(clients).where(and(clientsScope(access, input.brand),
      input.search ? sql`instr(lower(${clients.name}), lower(${input.search})) > 0` : undefined))
      .orderBy(input.selected ? sql`${clients.id} = ${input.selected} DESC` : asc(clients.name), asc(clients.name), asc(clients.id)).limit(100);
  }),
  sales: {
    list: salesList("vendas"),
    save: authed.input(scope.merge(order).extend({ id: id.optional() })).handler(async ({ input, context }) => {
      check(context, input.brand, "vendas", true);
      const access = await operatorAccess(context, input.brand);
      await validateSeller(access, input.brand, input.sellerId);
      const [customer] = await db.select({ id: clients.id }).from(clients)
        .where(and(clientsScope(access, input.brand), eq(clients.id, input.clientId))).limit(1);
      if (!customer) throw notFound();
      const values = { clientId: input.clientId, sellerId: input.sellerId, date: input.date, product: input.product, status: input.status };
      if (!input.id) {
        const created = crypto.randomUUID();
        await db.insert(sales).values({ ...values, id: created, brand: input.brand });
        return { id: created };
      }
      const [updated] = await db.update(sales).set(values).where(and(salesScope(access, input.brand), eq(sales.id, input.id))).returning({ id: sales.id });
      if (!updated) throw notFound();
      return updated;
    }),
  },
  filter: salesList("filtragem"),
  summary: authed.input(scope.extend({ tab: z.enum(["painel", "relatorios", "evolucao", "comparativo"]), month: z.string().regex(/^(19\d{2}|20\d{2})-(0[1-9]|1[0-2])$/) })).handler(async ({ input, context }) => {
    check(context, input.brand, input.tab);
    const access = await operatorAccess(context, input.brand);
    const [year, month] = input.month.split("-").map(Number);
    const offset = (diff: number) => new Date(Date.UTC(year, month - 1 + diff, 1)).toISOString().slice(0, 10);
    const start = offset(input.tab === "comparativo" ? -1 : input.tab === "evolucao" ? -11 : 0);
    const period = sql<string>`substr(${sales.date}, 1, 7)`;
    const rows = await db.select({ month: period, status: sales.status, total: count() }).from(sales)
      .where(and(salesScope(access, input.brand), gte(sales.date, start), lt(sales.date, offset(1)))).groupBy(period, sales.status);
    const sellers = input.tab === "relatorios" ? await db.select({ sellerId: sales.sellerId, seller: employees.name, status: sales.status, total: count() })
      .from(sales).innerJoin(employees, eq(sales.sellerId, employees.id))
      .where(and(salesScope(access, input.brand), gte(sales.date, start), lt(sales.date, offset(1))))
      .groupBy(sales.sellerId, employees.name, sales.status).orderBy(asc(employees.name)) : [];
    return { rows, sellers };
  }),
};
