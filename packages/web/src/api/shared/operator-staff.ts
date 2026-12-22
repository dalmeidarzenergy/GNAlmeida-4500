import { ORPCError } from "@orpc/server";
import { and, eq, type SQLWrapper } from "drizzle-orm";
import { db } from "../database";
import { employees, operatorUserEmployees } from "../database/schema";
import type { ExternalOperator, Operator } from "../../shared/operators";

export const isOperatorDirector = (role: string) => role === "admin" || role === "diretor";
export const iberdrolaStaff = eq(employees.operator, "iberdrola");

export async function operatorEmployeeId(userId: string, operator: ExternalOperator) {
  const [row] = await db.select({ id: employees.id }).from(operatorUserEmployees)
    .innerJoin(employees, and(eq(employees.id, operatorUserEmployees.employeeId), eq(employees.operator, operator), eq(employees.status, "ativo")))
    .where(and(eq(operatorUserEmployees.userId, userId), eq(operatorUserEmployees.operator, operator)));
  return row?.id ?? null;
}

export async function operatorOwnerScope(context: { role: string; user: { id: string } }, operator: ExternalOperator, column: SQLWrapper) {
  return isOperatorDirector(context.role) ? undefined : eq(column, (await operatorEmployeeId(context.user.id, operator)) ?? -1);
}

export async function assertOperatorEmployee(operator: Operator, id: number, active = false) {
  const [row] = await db.select({ id: employees.id, name: employees.name, status: employees.status }).from(employees)
    .where(and(eq(employees.operator, operator), eq(employees.id, id)));
  if (!row || (active && row.status !== "ativo")) {
    throw new ORPCError("BAD_REQUEST", { message: "Escolha um funcionário válido deste operador." });
  }
  return row;
}
