import { afterAll, expect, test } from "bun:test";
import { createClient } from "@libsql/client";
import { createORPCClient } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import { hashPassword } from "better-auth/crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AppRouterClient } from "../../src/api";
import { GOLD_ROOT, goldModule, goldPath, isGoldMirrorPath, navItems } from "../../src/shared/navigation";

const ddl = process.env.TEST_CRM_SCHEMA;
if (!ddl) throw new Error("Provide TEST_CRM_SCHEMA pointing to a fresh drizzle-kit generate SQL file (see GOLD-ENERGY.md).");
const dir = mkdtempSync(join(tmpdir(), "crm-gold-test-"));
process.env.DATABASE_URL = `file:${join(dir, "fixture.db")}`;
delete process.env.DATABASE_AUTH_TOKEN;
process.env.WEBSITE_URL = "http://localhost:4200";
process.env.BETTER_AUTH_SECRET = "test-only-gold-energy-fixture-secret-not-for-production";
process.env.APPLICATION_ID = "gold-test";
process.env.VITE_RUNABLE_AUTH_ISSUER = "https://example.invalid";
const sql = createClient({ url: process.env.DATABASE_URL });
afterAll(() => { sql.close(); rmSync(dir, { recursive: true, force: true }); });

test("Gold navigation keeps only the selected tabs without changing Iberdrola", () => {
  const items = [...navItems()].map(({ to }) => to);
  expect(items.filter((to) => to.startsWith(GOLD_ROOT))).toEqual(
    ["/", "/clientes", "/vendas", "/relatorios", "/evolucao", "/comparativo", "/filtragem"].map(goldPath),
  );
  for (const path of ["/clientes-a-tratar", "/reports-venda", "/vendas-criticas", "/estado-vtv", "/w2l", "/metas", "/medem", "/campanhas", "/propostas"]) {
    expect(items).toContain(path);
    expect(isGoldMirrorPath(path)).toBe(false);
  }
  expect(isGoldMirrorPath("/vendas/importar")).toBe(true);
  expect(isGoldMirrorPath("/venda/42")).toBe(true);
});

test("Gold migrations, authenticated CRM and dashboard are isolated from the general dashboard", async () => {
  const full = await Bun.file(ddl).text();
  const legacy = full.split("--> statement-breakpoint").filter((s) => !s.includes("`gold_")).join("\n");
  await sql.executeMultiple(legacy);
  await sql.executeMultiple(`
    INSERT INTO employees(id,name,email,hire_date,commission_rate,created_at) VALUES
      (1,'Gestor A','a@example.invalid','2020-01-01',25,1),
      (2,'Gestor B','b@example.invalid','2020-01-01',50,1);
    INSERT INTO clients(id,name,nif,phone,owner_id,created_at) VALUES (1,'Iberdrola fixture','123456789','910000000',1,1);
    INSERT INTO sales(id,number,client_id,seller_id,date,status,service,created_at) VALUES
      (1,'VD-2026-0001',1,1,'2026-12-10','Em Fornecimento','LUZ',1);
    INSERT INTO sales_targets(seller_id,month,target) VALUES (1,'2026-12',8);
  `);
  const migration = await Bun.file(new URL("../../scripts/gold-energy-schema.sql", import.meta.url)).text();
  await sql.executeMultiple(migration);
  await sql.executeMultiple(migration);
  expect((await sql.execute(`SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'gold_%'`)).rows).toHaveLength(8);
  const { auth } = await import("../../src/api/auth");
  const { createApp } = await import("../../src/api/__core/app");
  const { sales, goldSales } = await import("../../src/api/routes/sales");
  const { reports, goldReports } = await import("../../src/api/routes/reports");
  const { goldFiltragem } = await import("../../src/api/routes/filtragem");
  const app = createApp({ sales, reports, gold: { sales: goldSales, reports: goldReports, filtragem: goldFiltragem } });
  const api = (cookie = "") => createORPCClient<AppRouterClient>(new RPCLink({
    url: "http://localhost:4200/api/rpc",
    headers: () => ({ cookie }),
    fetch: (request) => app.request(request),
  }));
  const password = "Test-gold-fixture-0123";
  const hash = await hashPassword(password);
  async function signIn(id: string, role: string, employeeId: number, permissions: Record<string, { view: boolean; edit: boolean }> | null) {
    const email = `${id}@example.invalid`;
    await sql.batch([
      { sql: `INSERT INTO user(id,name,email) VALUES (?,?,?)`, args: [id, id, email] },
      { sql: `INSERT INTO account(id,account_id,provider_id,user_id,password,updated_at) VALUES (?,?,'credential',?,?,1)`, args: [id, id, id, hash] },
      { sql: `INSERT INTO user_roles(user_id,role,employee_id,permissions,created_at) VALUES (?,?,?,?,1)`, args: [id, role, employeeId, permissions && JSON.stringify(permissions)] },
    ]);
    const res = await auth.handler(new Request("http://localhost:4200/api/auth/sign-in/email", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password }),
    }));
    if (!res.ok) throw new Error(await res.text());
    const cookie = res.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
    return api(cookie);
  }
  const admin = await signIn("admin-fixture", "admin", 1, null);
  const denied = await signIn("denied-fixture", "vendedor", 2, null);
  const scoped = await signIn("scoped-fixture", "vendedor", 2, Object.fromEntries(
    ["/vendas", "/clientes", "/clientes-a-tratar", "/metas", "/filtragem"].map((path) => [goldModule(path), { view: true, edit: true }]),
  ));
  const month = "2026-12";
  for (const [namespace, routes] of Object.entries({ sales: goldSales, reports: goldReports, filtragem: goldFiltragem })) {
    async function scan(tree: object, path: string) {
      if ("~orpc" in tree) {
        const res = await app.request(`/api/rpc/gold/${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: '{"json":{}}' });
        expect(res.status).toBe(401);
      } else for (const [key, value] of Object.entries(tree)) await scan(value, `${path}/${key}`);
    }
    await scan(routes, namespace);
  }
  await expect(denied.gold.reports.dashboard({ month })).rejects.toMatchObject({ code: "FORBIDDEN" });
  await expect(denied.gold.sales.orders.list()).rejects.toMatchObject({ code: "FORBIDDEN" });
  const before = await admin.reports.dashboard({ month });
  expect(before.sales?.monthTotal).toBe(1);
  expect(before.sales?.target).toBe(8);
  const initial = await admin.gold.reports.dashboard({ month });
  expect(initial.sales?.monthTotal).toBe(0);
  expect(initial.hr).toBeNull();
  expect(await admin.gold.sales.clients.list()).toEqual([]);
  expect(await admin.gold.sales.orders.list()).toEqual([]);
  const details = { name: "Gold fixture", nif: "123456789", contact: "910000001", w2l: true, signatureDate: "2026-12-11", saleStatus: "Em Fornecimento" };
  const sale = await admin.gold.sales.orders.create({ ownerId: 1, service: "LUZ", details });
  expect(sale.number).toBe("GE-2026-0001");
  expect(sale.supplier).toBe("Gold Energy");
  expect((await admin.gold.sales.clients.list())[0]).toMatchObject({ name: "Gold fixture", saleCount: 1 });
  expect((await admin.sales.clients.list())[0]).toMatchObject({ name: "Iberdrola fixture", saleCount: 1 });
  expect((await admin.gold.sales.orders.list())[0]).toMatchObject({ clientName: "Gold fixture" });
  expect((await admin.gold.sales.orders.history({ id: sale.id }))[0]?.status).toBe("Em Fornecimento");
  expect(await scoped.gold.sales.orders.list()).toEqual([]);
  await expect(scoped.gold.sales.orders.remove({ id: sale.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
  await expect(scoped.gold.sales.orders.setStatus({ id: sale.id, status: "Control" })).rejects.toMatchObject({ code: "NOT_FOUND" });
  await expect(scoped.gold.sales.clients.remove({ id: sale.clientId })).rejects.toMatchObject({ code: "FORBIDDEN" });
  await sql.execute({ sql: "INSERT INTO gold_sales_targets(seller_id,month,target) VALUES (1,?,3)", args: [month] });
  await expect(admin.gold.sales.targets.set({ sellerId: 1, month, target: 9, commissionRate: 99 })).rejects.toMatchObject({ code: "FORBIDDEN" });
  await expect(scoped.gold.sales.targets.list({ month })).rejects.toMatchObject({ code: "FORBIDDEN" });
  expect((await sql.execute("SELECT commission_rate FROM employees WHERE id=1")).rows[0]?.commission_rate).toBe(25);
  const after = await admin.gold.reports.dashboard({ month });
  expect(after.sales?.monthTotal).toBe(1);
  expect(after.sales?.target).toBe(3);
  expect(await admin.reports.dashboard({ month })).toEqual(before);
  expect((await admin.gold.filtragem.run({ source: "crm" })).rows.map((row) => row.clientName)).toEqual(["Gold fixture"]);
  expect((await scoped.gold.filtragem.run({ source: "crm" })).total).toBe(0);
  await expect(admin.gold.filtragem.run({ source: "autos" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  await expect(admin.gold.sales.leads.create({ ownerId: 1, service: "LUZ", details })).rejects.toMatchObject({ code: "FORBIDDEN" });
  await expect(admin.gold.sales.leads.reports.create({ leadId: 1, note: "Fixture report" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  await expect(scoped.gold.sales.download({ id: 1 })).rejects.toMatchObject({ code: "FORBIDDEN" });
  await expect(admin.gold.reports.medem({ month })).rejects.toMatchObject({ code: "FORBIDDEN" });
  const imported = await admin.gold.sales.orders.importMany({ rows: [{ row: 1, sellerId: 1, service: "LUZ", details: { ...details, nif: "234567890" } }] });
  expect(imported[0]).toMatchObject({ ok: true, number: "GE-2026-0002" });
  expect(await admin.reports.dashboard({ month })).toEqual(before);
  expect((await sql.execute("PRAGMA foreign_key_check")).rows).toEqual([]);
}, 20000);
