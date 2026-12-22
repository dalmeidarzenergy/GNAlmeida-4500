import { ORPCError } from "@orpc/server";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { goldModule } from "../../shared/navigation";
import { EXTERNAL_OPERATORS, employeeModule } from "../../shared/operators";
import { db } from "../database";
import { employees, operatorUserEmployees, user } from "../database/schema";
import { authed, requireRoles, type Permissions } from "../middleware/auth";
import { assertOperatorEmployee, isOperatorDirector, operatorEmployeeId } from "../shared/operator-staff";

const operatorField = z.enum(EXTERNAL_OPERATORS);
const scope = z.object({ operator: operatorField });
const id = z.number().int().positive();
const staffFields = {
  id: employees.id, name: employees.name, email: employees.email, phone: employees.phone, nif: employees.nif,
  hireDate: employees.hireDate, status: employees.status, managerId: employees.managerId,
};
const staffForm = z.object({
  id: id.optional(), name: z.string().trim().min(1).max(160), email: z.string().trim().email().max(254),
  phone: z.string().trim().max(40).nullable(), nif: z.string().trim().regex(/^\d{9}$/).nullable(),
  hireDate: z.string().date(), status: z.enum(["ativo", "suspenso", "inativo"]), managerId: id.nullable(),
});
const linkAdmin = requireRoles("admin", "diretor").use(({ context, next }) => {
  if (!context.permissions.utilizadores?.view || !context.permissions.utilizadores?.edit) throw new ORPCError("FORBIDDEN");
  return next();
});
function guard(permissions: Permissions, operator: z.infer<typeof operatorField>, write = false) {
  const grant = permissions[employeeModule(operator)];
  if (!grant?.view || (write && !grant.edit)) throw new ORPCError("FORBIDDEN");
}

export const operatorStaff = {
  goldOptions: authed.handler(async ({ context }) => {
    if (!["/", "/vendas", "/clientes", "/relatorios", "/evolucao", "/comparativo", "/filtragem"].some((path) => context.permissions[goldModule(path)]?.view)) throw new ORPCError("FORBIDDEN");
    const selfId = await operatorEmployeeId(context.user.id, "goldenergy");
    const options = await db.select({ id: employees.id, name: employees.name, status: employees.status, hireDate: employees.hireDate, terminationDate: employees.terminationDate })
      .from(employees).where(and(eq(employees.operator, "goldenergy"), isOperatorDirector(context.role) ? undefined : eq(employees.id, selfId ?? -1))).orderBy(employees.name);
    return { selfId, options };
  }),
  list: authed.input(scope).handler(({ input, context }) => {
    guard(context.permissions, input.operator);
    return db.select(staffFields).from(employees).where(eq(employees.operator, input.operator)).orderBy(employees.name);
  }),
  save: authed.input(scope.merge(staffForm)).handler(async ({ input, context }) => {
    guard(context.permissions, input.operator, true);
    const { id, operator, ...values } = input;
    return db.transaction(async (tx) => {
      const staff = await tx.select({ id: employees.id, managerId: employees.managerId }).from(employees).where(eq(employees.operator, operator));
      const byId = new Map(staff.map((x) => [x.id, x]));
      if (id && !byId.has(id)) throw new ORPCError("NOT_FOUND");
      const seen = new Set(id ? [id] : []);
      for (let manager = values.managerId; manager != null;) {
        const row = byId.get(manager);
        if (!row || seen.has(manager)) throw new ORPCError("BAD_REQUEST", { message: "Escolha um responsável deste operador, sem ciclos na hierarquia." });
        seen.add(manager);
        manager = row.managerId;
      }
      if (id) {
        await tx.update(employees).set(values).where(and(eq(employees.id, id), eq(employees.operator, operator)));
        return { id };
      }
      const [row] = await tx.insert(employees).values({ ...values, operator, d2dConsulting: false }).returning({ id: employees.id });
      return row;
    });
  }),
  account: linkAdmin.input(z.object({ userId: z.string().min(1) })).handler(async ({ input }) => {
    const [staff, links] = await Promise.all([
      db.select({ id: employees.id, name: employees.name, operator: employees.operator, status: employees.status })
        .from(employees).where(inArray(employees.operator, [...EXTERNAL_OPERATORS])).orderBy(employees.name),
      db.select({ operator: operatorUserEmployees.operator, employeeId: operatorUserEmployees.employeeId })
        .from(operatorUserEmployees).where(eq(operatorUserEmployees.userId, input.userId)),
    ]);
    return { staff, links };
  }),
  link: linkAdmin.input(scope.extend({ userId: z.string().min(1), employeeId: id.nullable() })).handler(async ({ input }) => {
    const { userId, employeeId, operator } = input;
    const [account] = await db.select({ id: user.id }).from(user).where(eq(user.id, userId));
    if (!account) throw new ORPCError("NOT_FOUND");
    if (employeeId == null) {
      await db.delete(operatorUserEmployees).where(and(eq(operatorUserEmployees.userId, userId), eq(operatorUserEmployees.operator, operator)));
    } else {
      await assertOperatorEmployee(operator, employeeId, true);
      try {
        await db.insert(operatorUserEmployees).values({ userId, operator, employeeId })
          .onConflictDoUpdate({ target: [operatorUserEmployees.userId, operatorUserEmployees.operator], set: { employeeId } });
      } catch (error) {
        if (!String(error).includes('UNIQUE constraint failed') && !String((error as Error)?.cause).includes('UNIQUE constraint failed')) throw error;
        throw new ORPCError("CONFLICT", { message: "Esta ficha já está associada a outra conta." });
      }
    }
    return { ok: true };
  }),
};
