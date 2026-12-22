import { iberdrolaStaff } from "../shared/operator-staff";
import { ORPCError } from "@orpc/server";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "../database";
import { employeeDocuments, employees } from "../database/schema";
import { requireEdit } from "../middleware/auth";
import { employeeDocumentProblem, matchesEmployeeDocumentSignature } from "../shared/employee-documents";
import { teamScopeIds } from "./hr";

const protectedDocuments = requireEdit("funcionarios").use(async ({ context, next }) => {
  if (!context.permissions.funcionarios?.view) throw new ORPCError("FORBIDDEN");
  return next();
});
const staffInput = z.object({ employeeId: z.number().int().positive() });

async function requireEmployeeAccess(context: { role: string; employeeId: number | null }, id: number) {
  if (context.role === "chefe" && !(await teamScopeIds(context)).includes(id)) throw new ORPCError("FORBIDDEN");
  const [employee] = await db.select({ id: employees.id }).from(employees).where(and(iberdrolaStaff, eq(employees.id, id)));
  if (!employee) throw new ORPCError("NOT_FOUND", { message: "Funcionário não encontrado." });
}

export const employeeDocumentsRoute = {
  list: protectedDocuments.input(staffInput).handler(async ({ context, input }) => {
    await requireEmployeeAccess(context, input.employeeId);
    return db.select({ id: employeeDocuments.id, name: employeeDocuments.name, size: employeeDocuments.size, createdAt: employeeDocuments.createdAt })
      .from(employeeDocuments).where(eq(employeeDocuments.employeeId, input.employeeId))
      .orderBy(desc(employeeDocuments.createdAt), desc(employeeDocuments.id));
  }),
  upload: protectedDocuments.input(staffInput.extend({ file: z.file() })).handler(async ({ context, input }) => {
    await requireEmployeeAccess(context, input.employeeId);
    const { file } = input;
    const problem = employeeDocumentProblem(file);
    if (problem) throw new ORPCError("BAD_REQUEST", { message: problem });
    const content = Buffer.from(await file.arrayBuffer());
    if (!matchesEmployeeDocumentSignature(file.name, content)) {
      throw new ORPCError("BAD_REQUEST", { message: "O conteúdo não corresponde ao formato do ficheiro." });
    }
    const id = crypto.randomUUID();
    await db.insert(employeeDocuments).values({ id, employeeId: input.employeeId, name: file.name, size: file.size, content });
    return { id };
  }),
  download: protectedDocuments.input(staffInput.extend({ id: z.uuid() })).handler(async ({ context, input }) => {
    await requireEmployeeAccess(context, input.employeeId);
    const [doc] = await db.select({ name: employeeDocuments.name, content: employeeDocuments.content })
      .from(employeeDocuments).where(and(eq(employeeDocuments.id, input.id), eq(employeeDocuments.employeeId, input.employeeId)));
    if (!doc) throw new ORPCError("NOT_FOUND", { message: "Documento não encontrado nesta ficha." });
    return new File([new Uint8Array(doc.content)], doc.name, { type: "application/octet-stream" });
  }),
};
