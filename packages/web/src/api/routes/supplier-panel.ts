import { ORPCError } from "@orpc/server";
import { and, count, eq, gte, inArray, lt, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { db } from "../database";
import { companySettings, employees, sales, teams } from "../database/schema";
import { localPhotoUrl } from "../lib/s3";
import { requireView } from "../middleware/auth";
import { SALE_COUNTED, SERVICE_LABELS } from "../shared/client-forms";
import { companyKind, saleServiceInput, supplierPanelArea } from "../shared/workspace-config";
import { readWorkspace } from "./workspace-config";

const areaId = z.string().regex(/^[a-z0-9-]{1,50}$/);
const monthKey = z.string().regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/);
const counted = inArray(sales.status, SALE_COUNTED);
const saleMonth = sql<string>`substr(${sales.date}, 1, 7)`;
const commercialSale = sql`(json_type(${sales.details}, '$.w2l') is not 'true' or json_type(${sales.details}, '$.w2lAdvanced') is 'true')`;

async function resolveSupplier(id: string, canViewPanel: boolean | undefined) {
  if (!canViewPanel) throw new ORPCError("FORBIDDEN", { message: "Sem permissão para ver o painel." });
  const { config } = await readWorkspace();
  const area = supplierPanelArea(config, id);
  if (!area) throw new ORPCError("NOT_FOUND", { message: "O painel desta subárea não está disponível." });
  return { supplier: area.supplier, config };
}

// O mesmo critério histórico serve o filtro e o ranking: o chefe e os membros à data da venda.
const teamAtSale = sql`(
  (${sales.sellerId} = ${teams.leaderId} or exists (
    select 1 from team_memberships tm where tm.team_id = ${teams.id} and tm.employee_id = ${sales.sellerId}
      and tm.start_date <= ${sales.date} and (tm.end_date is null or tm.end_date >= ${sales.date})
  )) and (
    not exists (select 1 from team_periods tp where tp.team_id = ${teams.id}) or exists (
      select 1 from team_periods tp where tp.team_id = ${teams.id}
        and tp.start_date <= ${sales.date} and (tp.end_date is null or tp.end_date >= ${sales.date})
    )
  )
)`;

function offsetMonth(key: string, offset: number) {
  const [year, month] = key.split("-").map(Number);
  const serial = year * 12 + month - 1 + offset;
  return `${String(Math.floor(serial / 12)).padStart(4, "0")}-${String(serial % 12 + 1).padStart(2, "0")}`;
}

// Metas próprias do comercializador, partilhadas por subáreas com a mesma associação.
const targetKey = (supplier: string, month: string) => `supplier-panel-target:${month}:${supplier}`;
const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, "pt-PT");

export function createSupplierPanel(orderScope: (ctx: { role: string; employeeId: number | null }) => Promise<SQL | undefined>) {
  const panel = requireView("vendas");
  return {
    supplierPanel: panel.input(z.object({
      areaId, month: z.union([monthKey, z.literal("")]),
      months: z.union([z.literal(0), z.literal(3), z.literal(6), z.literal(12)]).default(6),
      services: z.array(saleServiceInput).min(1).max(100).optional(),
      sellerId: z.number().int().positive().nullable().optional(),
      teamId: z.number().int().positive().nullable().optional(),
    })).handler(async ({ input, context }) => {
      const { supplier, config } = await resolveSupplier(input.areaId, context.permissions.painel?.view);
      const kind = companyKind(config, supplier);
      const scope = and(eq(sales.supplier, supplier), await orderScope(context), commercialSale);
      const month = input.month || new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Lisbon" }).slice(0, 7);
      const previous = offsetMonth(month, -1);
      const selectedServices = input.services && new Set(input.services);
      // Com todos os serviços ativos, contam também os registos antigos sem serviço classificado.
      const serviceFilter = selectedServices && (kind === "operador" || !SERVICE_LABELS.every((s) => selectedServices.has(s)))
        ? inArray(sales.service, [...selectedServices]) : undefined;
      const teamFilter = input.teamId ? sql`exists (select 1 from teams where ${eq(teams.id, input.teamId)} and ${teamAtSale})` : undefined;
      const filtered = and(scope, serviceFilter, teamFilter, input.sellerId ? eq(sales.sellerId, input.sellerId) : undefined);
      const upToMonth = lt(sales.date, `${month}-32`);
      const dateFilter = input.month ? and(gte(sales.date, `${month}-01`), upToMonth) : undefined;
      const trendStart = input.months ? offsetMonth(month, 1 - input.months) : undefined;
      const trendFilter = and(filtered, upToMonth, trendStart ? gte(sales.date, `${trendStart}-01`) : undefined);

      const [status, sellers, leaders, evolution, monthly, sellerOptions, teamOptions, targets, historicalServices] = await Promise.all([
        db.select({ status: sales.status, count: count() }).from(sales)
          .where(and(filtered, dateFilter)).groupBy(sales.status),
        db.select({ id: employees.id, name: employees.name, photoKey: employees.photoKey, orders: count() })
          .from(sales).innerJoin(employees, eq(employees.id, sales.sellerId))
          .where(and(filtered, dateFilter, counted)).groupBy(employees.id),
        db.select({
          id: teams.id, teamName: teams.name, color: teams.color, name: employees.name, photoKey: employees.photoKey, orders: count(),
          contributingMembers: count(sql`distinct case when ${sales.sellerId} <> ${teams.leaderId} then ${sales.sellerId} end`),
        })
          .from(sales).innerJoin(teams, teamAtSale).innerJoin(employees, eq(employees.id, teams.leaderId))
          .where(and(filtered, dateFilter, counted, input.teamId ? eq(teams.id, input.teamId) : undefined)).groupBy(teams.id),
        db.select({ month: saleMonth, orders: count(sql`case when ${counted} then 1 end`) }).from(sales)
          .where(trendFilter).groupBy(saleMonth).orderBy(saleMonth),
        db.select({ month: saleMonth, orders: count() }).from(sales)
          .where(and(filtered, counted, upToMonth, gte(sales.date, `${previous}-01`))).groupBy(saleMonth),
        db.selectDistinct({ id: employees.id, name: employees.name }).from(sales)
          .innerJoin(employees, eq(employees.id, sales.sellerId)).where(scope),
        db.selectDistinct({ id: teams.id, teamName: teams.name, leaderName: employees.name }).from(sales)
          .innerJoin(teams, teamAtSale).leftJoin(employees, eq(employees.id, teams.leaderId)).where(scope),
        db.select({ value: companySettings.value }).from(companySettings).where(eq(companySettings.key, targetKey(supplier, month))),
        kind === "operador" ? db.selectDistinct({ service: sales.service }).from(sales).where(scope) : [],
      ]);
      const monthlyCounts = new Map(monthly.map((r) => [r.month, r.orders]));
      const trendCounts = new Map(evolution.map((r) => [r.month, r.orders]));
      const start = trendStart ?? evolution.find((r) => monthKey.safeParse(r.month).success)?.month ?? month;
      // Em históricos muito longos, não preencher décadas sem dados; conservar os meses registados e o fim do intervalo.
      const byMonth = Number(month.slice(0, 4)) - Number(start.slice(0, 4)) >= 50
        ? [...evolution.filter((r) => monthKey.safeParse(r.month).success && r.month < month), { month, orders: trendCounts.get(month) ?? 0 }]
        : [];
      if (!byMonth.length) {
        for (let key = start; key <= month; key = offsetMonth(key, 1)) {
          byMonth.push({ month: key, orders: trendCounts.get(key) ?? 0 });
          if (key === month) break;
        }
      }
      const byOrders = (a: { orders: number; name: string }, b: { orders: number; name: string }) => b.orders - a.orders || byName(a, b);
      const withPhoto = <T extends { photoKey: string | null }>({ photoKey, ...row }: T) => ({ ...row, photoUrl: localPhotoUrl(photoKey) });
      return {
        supplier, kind, month, byMonth, intervalSupplied: evolution.reduce((n, row) => n + row.orders, 0),
        registered: status.reduce((n, row) => n + row.count, 0),
        supplied: status.reduce((n, row) => n + (SALE_COUNTED.includes(row.status) ? row.count : 0), 0),
        monthSupplied: monthlyCounts.get(month) ?? 0, previousSupplied: monthlyCounts.get(previous) ?? 0,
        target: Number(targets[0]?.value) || null,
        byStatus: status.sort((a, b) => b.count - a.count || a.status.localeCompare(b.status, "pt-PT")),
        bySeller: sellers.sort(byOrders).map(withPhoto),
        byTeam: leaders.sort(byOrders).map(withPhoto),
        historicalServices: historicalServices.flatMap(({ service }) => service ? [service] : []),
        sellerOptions: sellerOptions.sort(byName),
        teamOptions: teamOptions.map(({ id, teamName, leaderName }) => ({ id, name: leaderName ? `${leaderName} · ${teamName}` : teamName })).sort(byName),
      };
    }),
    setSupplierTarget: panel.input(z.object({ areaId, supplier: z.string(), month: monthKey, target: z.number().int().min(0).max(1000000) }))
      .handler(async ({ input, context }) => {
        if (context.role !== "admin" || !context.permissions.metas?.edit) throw new ORPCError("FORBIDDEN", { message: "Sem permissão para editar a meta." });
        const { supplier } = await resolveSupplier(input.areaId, context.permissions.painel?.view);
        if (input.supplier !== supplier) throw new ORPCError("CONFLICT", { message: "O comercializador da subárea mudou. Atualize o painel." });
        const key = targetKey(supplier, input.month);
        if (!input.target) await db.delete(companySettings).where(eq(companySettings.key, key));
        else {
          const value = String(input.target);
          await db.insert(companySettings).values({ key, value }).onConflictDoUpdate({ target: companySettings.key, set: { value, updatedAt: new Date() } });
        }
        return { ok: true };
      }),
  };
}
