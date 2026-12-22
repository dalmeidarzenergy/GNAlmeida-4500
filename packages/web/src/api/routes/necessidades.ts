import { iberdrolaStaff } from "../shared/operator-staff";
import { ORPCError } from "@orpc/server";
import { and, between, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../database";
import { clients, employees, sales, salesTargets, saleStatusHistory } from "../database/schema";
import { requireView } from "../middleware/auth";
import { SERVICE_LABELS } from "../shared/client-forms";
import { activeInMonth } from "../shared/hierarchy";
import { negativeStatuses, summarizeNeedsActivity } from "../shared/necessidades-activity";
import { salesOwnerScope } from "./sales";

export const necessidades = {
  month: requireView("necessidades")
    .input(z.object({ month: z.string().regex(/^(?:19\d{2}|[2-9]\d{3})-(?:0[1-9]|1[0-2])$/) }))
    .handler(async ({ input: { month }, context }) => {
      if (!context.permissions.metas?.view || !context.permissions.vendas?.view) {
        throw new ORPCError("FORBIDDEN", { message: "É necessário ter acesso a Metas e Vendas." });
      }
      const start = `${month}-01`, end = `${month}-31`;
      const employeeScope = and(iberdrolaStaff, await salesOwnerScope(context, employees.id), eq(employees.d2dConsulting, true));
      // Mesma seleção de serviços e W2L que a página Vendas. Uma venda DUAL conta uma vez (estado principal).
      const salesInMonth = and(employeeScope, between(sales.date, start, end), inArray(sales.service, SERVICE_LABELS), sql`(json_type(${sales.details}, '$.w2l') IS NOT 'true' OR json_type(${sales.details}, '$.w2lAdvanced') IS 'true')`);
      const previous = sql<string | null>`(select h.status from sale_status_history h
        where h.sale_id = ${saleStatusHistory.saleId} and h.energy = ${saleStatusHistory.energy}
          and (h.changed_on, h.id) < (${saleStatusHistory.changedOn}, ${saleStatusHistory.id})
        order by h.changed_on desc, h.id desc limit 1)`;
      const [people, goals, entries, changes] = await Promise.all([
        db.select({ id: employees.id, name: employees.name, status: employees.status, hireDate: employees.hireDate, terminationDate: employees.terminationDate }).from(employees).where(employeeScope).orderBy(employees.name),
        db.select({ sellerId: salesTargets.sellerId, target: salesTargets.target }).from(salesTargets).innerJoin(employees, eq(employees.id, salesTargets.sellerId))
          .where(and(employeeScope, eq(salesTargets.month, month))).orderBy(salesTargets.id),
        db.select({ date: sales.date, sellerId: sales.sellerId }).from(sales).innerJoin(clients, eq(clients.id, sales.clientId))
          .innerJoin(employees, eq(employees.id, sales.sellerId))
          .where(salesInMonth),
        db.select({ date: saleStatusHistory.changedOn, sellerId: sales.sellerId, status: saleStatusHistory.status, previous }).from(saleStatusHistory)
          .innerJoin(sales, eq(sales.id, saleStatusHistory.saleId)).innerJoin(clients, eq(clients.id, sales.clientId))
          .innerJoin(employees, eq(employees.id, sales.sellerId))
          .where(and(salesInMonth, eq(saleStatusHistory.energy, "luz"), inArray(saleStatusHistory.status, negativeStatuses), between(saleStatusHistory.changedOn, start, end))),
      ]);
      const targetBySeller = new Map<number, number>();
      for (const goal of goals) if (!targetBySeller.has(goal.sellerId)) targetBySeller.set(goal.sellerId, goal.target);
      const sellers = people.filter((person) => context.role === "vendedor" || activeInMonth(person, month))
        .map(({ id, name }) => ({ id, name, target: targetBySeller.get(id) ?? 0 }));
      return summarizeNeedsActivity(sellers, new Map(people.map(({ id, name }) => [id, name])), entries, changes);
    }),
};
