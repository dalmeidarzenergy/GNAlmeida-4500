import { ORPCError } from "@orpc/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "../database";
import { companySettings } from "../database/schema";
import { authed, requireRoles } from "../middleware/auth";
import { DEFAULT_WORKSPACE, workspaceSchema } from "../shared/workspace-config";

const SETTING = "workspace_sales_v1";
const documentSchema = z.object({ revision: z.number().int().min(1), config: workspaceSchema });

async function readDocument() {
  const [row] = await db.select({ value: companySettings.value }).from(companySettings).where(eq(companySettings.key, SETTING));
  if (!row) return { stored: null, document: { revision: 0, config: DEFAULT_WORKSPACE } };
  let value: unknown;
  try { value = JSON.parse(row.value ?? "null"); } catch { value = null; }
  const parsed = documentSchema.safeParse(value);
  if (!parsed.success) throw new ORPCError("INTERNAL_SERVER_ERROR", { message: "A configuração guardada não é válida." });
  return { stored: row.value, document: parsed.data };
}

export async function readWorkspace() { return (await readDocument()).document; }
const conflict = () => new ORPCError("CONFLICT", { message: "Outro administrador alterou a configuração. Recarregue a página antes de voltar a guardar." });

export const workspace = {
  get: authed.handler(readWorkspace),
  save: requireRoles("admin").input(documentSchema.extend({ revision: z.number().int().min(0) })).handler(async ({ input }) => {
    const { stored, document } = await readDocument();
    if (document.revision !== input.revision) throw conflict();
    const { config } = input;
    if (document.config.types.some((t) => !config.types.some((x) => x.id === t.id)) ||
        document.config.fields.some((f) => !config.fields.some((x) => x.key === f.key && x.kind === f.kind)) ||
        document.config.suppliers.some((s) => !config.suppliers.includes(s)) ||
        document.config.telecomServices.some((s) => !config.telecomServices.some((x) => x.id === s.id))) {
      throw new ORPCError("BAD_REQUEST", { message: "Não pode eliminar tipos, campos, empresas ou botões já guardados, nem mudar o formato dos campos. Arquive os botões, tipos e campos que deixaram de ser usados." });
    }
    const next = { revision: input.revision + 1, config };
    const value = JSON.stringify(next);
    const rows = stored === null
      ? await db.insert(companySettings).values({ key: SETTING, value }).onConflictDoNothing().returning({ key: companySettings.key })
      : await db.update(companySettings).set({ value, updatedAt: new Date() }).where(and(eq(companySettings.key, SETTING), eq(companySettings.value, stored))).returning({ key: companySettings.key });
    if (!rows.length) throw conflict();
    return next;
  }),
};
