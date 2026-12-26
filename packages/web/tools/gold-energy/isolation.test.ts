import { getSaleForm, getServiceLabels } from "../../src/api/shared/client-forms";
import { autoMap, prepareRow } from "../../src/web/lib/sale-import";
import { afterAll, expect, test } from "bun:test";
import { createClient } from "@libsql/client";
import { createORPCClient } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import { hashPassword } from "better-auth/crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AppRouterClient } from "../../src/api";
import { COMMERCIAL_BRANDS, commercialModule } from "../../src/shared/commercial-areas";
import { EXTERNAL_OPERATORS } from "../../src/shared/operators";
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
const migrationFile = (name: string) => Bun.file(new URL(`../../migrations/${name}.sql`, import.meta.url)).text();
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
  const legacy = full.split("--> statement-breakpoint").filter((s) => !s.includes("`gold_") && !s.includes("`commercial_") && !s.includes("`operator_user_employees`") && !s.includes("`idx_employees_operator_name`")).join("\n").replace(/^[^\S\n]*`operator` text DEFAULT 'iberdrola' NOT NULL,\n/m, "");
  await sql.executeMultiple(legacy);
  await sql.executeMultiple(`
    INSERT INTO employees(id,name,email,hire_date,commission_rate,created_at) VALUES
      (1,'Gestor A','a@example.invalid','2020-01-01',25,1),
      (2,'Gestor B','b@example.invalid','2020-01-01',50,1);
    INSERT INTO clients(id,name,nif,phone,owner_id,created_at) VALUES (1,'Iberdrola fixture','123456789','910000000',1,1);
    INSERT INTO sales(id,number,client_id,seller_id,date,status,service,created_at) VALUES
      (1,'VD-2026-0001',1,1,'2026-12-10','Em Fornecimento','LUZ',1);
    INSERT INTO sale_status_history(id,sale_id,status,changed_on,created_at) VALUES (7,1,'Em Fornecimento','2026-12-10',1);
    INSERT INTO sales_targets(seller_id,month,target) VALUES (1,'2026-12',8);
  `);
  const migration = await Bun.file(new URL("../../scripts/gold-energy-schema.sql", import.meta.url)).text();
  await sql.executeMultiple(migration);
  await sql.executeMultiple(migration);
  const commercialMigration = await Bun.file(new URL("../../migrations/commercial-areas.sql", import.meta.url)).text();
  await sql.executeMultiple(commercialMigration);
  await sql.executeMultiple(commercialMigration);
  await sql.executeMultiple(await migrationFile("operator-staff"));
  const references = await migrationFile("iberdrola-sale-references");
  await sql.executeMultiple(references);
  await sql.executeMultiple(references);
  expect((await sql.execute("SELECT id,number,client_id,seller_id FROM sales")).rows[0]).toMatchObject({ id: 1, number: "IB-2026-0001", client_id: 1, seller_id: 1 });
  expect((await sql.execute("SELECT id,sale_id FROM sale_status_history")).rows[0]).toMatchObject({ id: 7, sale_id: 1 });
  expect((await sql.execute("SELECT DISTINCT operator FROM employees")).rows).toMatchObject([{ operator: "iberdrola" }]);
  expect((await sql.execute(`SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'gold_%'`)).rows).toHaveLength(8);
  const { auth } = await import("../../src/api/auth");
  const { createApp } = await import("../../src/api/__core/app");
  const { sales, goldSales } = await import("../../src/api/routes/sales");
  const { reports, goldReports } = await import("../../src/api/routes/reports");
  const { goldFiltragem } = await import("../../src/api/routes/filtragem");
  const { commercialAreas } = await import("../../src/api/routes/commercial-areas");
  const { operatorStaff } = await import("../../src/api/routes/operator-staff");
  const { users } = await import("../../src/api/routes/users");
  const { hr } = await import("../../src/api/routes/hr");
  const app = createApp({ sales, reports, users, hr, operatorStaff, commercialAreas, gold: { sales: goldSales, reports: goldReports, filtragem: goldFiltragem } });
  const api = (cookie = "") => createORPCClient<AppRouterClient>(new RPCLink({
    url: "http://localhost:4200/api/rpc",
    headers: () => ({ cookie }),
    fetch: (request) => app.request(request),
  }));
  const password = "Test-gold-fixture-0123";
  const hash = await hashPassword(password);
  async function signIn(id: string, role: string, employeeId: number | null, permissions: Record<string, { view: boolean; edit: boolean }> | null) {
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
  const grant = { view: true, edit: true };
  const scopedGrants = {
    ...Object.fromEntries(["/vendas", "/clientes", "/clientes-a-tratar", "/metas", "/filtragem"].map((path) => [goldModule(path), grant])),
    [commercialModule("meo", "vendas")]: grant,
    [commercialModule("meo", "clientes")]: grant,
  };
  const scoped = await signIn("scoped-fixture", "vendedor", 2, scopedGrants);
  const staffInput = { hireDate: "2020-01-01", status: "ativo" as const, phone: null, nif: null, managerId: null };
  const staff: Record<string, number> = {};
  for (const operator of EXTERNAL_OPERATORS) {
    expect(await admin.operatorStaff.list({ operator })).toEqual([]);
    const { id } = await admin.operatorStaff.save({ ...staffInput, operator, name: `Gestor ${operator}`, email: `${operator}@example.invalid` });
    staff[operator] = id;
  }
  const goldSeller = staff.goldenergy;
  const goldScoped = (await admin.operatorStaff.save({ ...staffInput, operator: "goldenergy", name: "Gestor associado", email: "scoped-fixture@example.invalid" })).id;
  const meoScoped = (await admin.operatorStaff.save({ ...staffInput, operator: "meo", name: "Gestor associado MEO", email: "scoped-fixture@example.invalid" })).id;
  expect((await admin.hr.employees.options()).map((row) => row.id).sort()).toEqual([1, 2]);
  expect((await admin.hr.employees.list()).map((row) => row.id).sort()).toEqual([1, 2]);
  await expect(admin.operatorStaff.save({ ...staffInput, operator: "meo", name: "Inválido", email: "test@example.invalid", managerId: goldSeller })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  await expect(admin.operatorStaff.save({ ...staffInput, operator: "meo", id: goldSeller, name: "Inválido", email: "test@example.invalid" })).rejects.toMatchObject({ code: "NOT_FOUND" });
  await expect(admin.users.update({ userId: "scoped-fixture", role: "vendedor", employeeId: goldSeller })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  await expect(admin.operatorStaff.link({ userId: "scoped-fixture", employeeId: 2, operator: "goldenergy" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  await expect(scoped.operatorStaff.link({ userId: "scoped-fixture", employeeId: goldScoped, operator: "goldenergy" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  await expect(scoped.operatorStaff.list({ operator: "goldenergy" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  await admin.operatorStaff.link({ userId: "denied-fixture", employeeId: goldSeller, operator: "goldenergy" });
  expect(await scoped.operatorStaff.goldOptions()).toEqual({ options: [], selfId: null });

  const month = "2026-12";
  async function scan(tree: object, path: string) {
    if ("~orpc" in tree) {
      const res = await app.request(`/api/rpc/${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: '{"json":{}}' });
      expect(res.status).toBe(401);
    } else for (const [key, value] of Object.entries(tree)) await scan(value, `${path}/${key}`);
  }
  await scan({ sales: goldSales, reports: goldReports, filtragem: goldFiltragem }, "gold");
  await scan(commercialAreas, "commercialAreas");
  await scan(operatorStaff, "operatorStaff");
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
  const details = { name: "Gold fixture", nif: "123456789", contact: "910000001", cpe: "PT0002000000000000XX", signatureDate: "2026-12-11", saleStatus: "CONVERTIDO", ncStatus: "OK NOK", ddc: false };
  await expect(admin.gold.sales.orders.create({ ownerId: 1, service: "LUZ", details })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  await expect(scoped.gold.sales.orders.create({ service: "LUZ", details })).rejects.toMatchObject({ code: "FORBIDDEN" });
  await expect(admin.gold.sales.orders.create({ ownerId: goldSeller, service: "LUZ", details: { ...details, cpe: null, w2l: true } })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  await expect(admin.gold.sales.orders.create({ ownerId: goldSeller, service: "LUZ", details: { ...details, ncStatus: "OK" } })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  await expect(admin.gold.sales.orders.create({ ownerId: goldSeller, service: "LUZ", details: { ...details, signatureDate: "2026-02-31" } })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  await expect(admin.gold.sales.orders.create({ ownerId: goldSeller, service: "LUZ", details: { ...details, saleStatus: "Em Fornecimento" } })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  await expect(admin.sales.orders.create({ ownerId: 1, service: "LUZ", details })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  const sale = await admin.gold.sales.orders.create({ ownerId: goldSeller, service: "LUZ", details });
  expect(sale.number).toBe("GE-2026-0001");
  expect(sale.supplier).toBe("Gold Energy");
  expect((await admin.gold.sales.clients.list())[0]).toMatchObject({ name: "Gold fixture", saleCount: 1 });
  expect((await admin.sales.clients.list())[0]).toMatchObject({ name: "Iberdrola fixture", saleCount: 1 });
  expect((await admin.gold.sales.orders.list())[0]).toMatchObject({ clientName: "Gold fixture" });
  expect((await admin.gold.sales.orders.history({ id: sale.id }))[0]?.status).toBe("CONVERTIDO");
  expect(await scoped.gold.sales.orders.list()).toEqual([]);
  await admin.operatorStaff.link({ userId: "scoped-fixture", employeeId: goldScoped, operator: "goldenergy" });
  await expect(scoped.gold.sales.orders.remove({ id: sale.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
  await expect(scoped.gold.sales.orders.setStatus({ id: sale.id, status: "Control" })).rejects.toMatchObject({ code: "NOT_FOUND" });
  await expect(scoped.gold.sales.clients.remove({ id: sale.clientId })).rejects.toMatchObject({ code: "FORBIDDEN" });
  await sql.execute({ sql: "INSERT INTO gold_sales_targets(seller_id,month,target) VALUES (?,?,3)", args: [goldSeller, month] });
  await expect(admin.gold.sales.targets.set({ sellerId: 1, month, target: 9, commissionRate: 99 })).rejects.toMatchObject({ code: "FORBIDDEN" });
  await expect(scoped.gold.sales.targets.list({ month })).rejects.toMatchObject({ code: "FORBIDDEN" });
  expect((await sql.execute("SELECT commission_rate FROM employees WHERE id=1")).rows[0]?.commission_rate).toBe(25);
  const after = await admin.gold.reports.dashboard({ month });
  expect(after.sales?.monthTotal).toBe(1);
  expect(after.sales?.target).toBe(3);
  expect((await admin.gold.reports.sales({ months: 1, month }))?.orders).toBe(1);
  expect((await admin.gold.reports.compare({ month }))?.months.ref.orders).toBe(1);
  const changeMonth = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Lisbon" }).slice(0, 7);
  expect((await admin.gold.reports.evolution({ granularity: "dia", month: changeMonth }))?.supplied).toBe(1);
  await expect(admin.gold.sales.orders.setStatus({ id: sale.id, status: "Control" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  await admin.gold.sales.orders.setStatus({ id: sale.id, status: "NÃO CONVERTIDO" });
  expect((await admin.gold.reports.evolution({ granularity: "dia", month: changeMonth }))?.supplied).toBe(0);
  await admin.gold.sales.orders.setStatus({ id: sale.id, status: "CONVERTIDO" });
  expect(await admin.reports.dashboard({ month })).toEqual(before);
  expect((await admin.gold.filtragem.run({ source: "crm" })).rows.map((row) => row.clientName)).toEqual(["Gold fixture"]);
  expect((await scoped.gold.filtragem.run({ source: "crm" })).total).toBe(0);
  await expect(admin.gold.filtragem.run({ source: "autos" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  await expect(admin.gold.sales.leads.create({ ownerId: 1, service: "LUZ", details })).rejects.toMatchObject({ code: "FORBIDDEN" });
  await expect(admin.gold.sales.leads.reports.create({ leadId: 1, note: "Fixture report" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  await expect(scoped.gold.sales.download({ id: 1 })).rejects.toMatchObject({ code: "FORBIDDEN" });
  expect(goldReports).not.toHaveProperty("medem");
  const removedReport = await app.request("/api/rpc/gold/reports/medem", { method: "POST" });
  expect(removedReport.status).toBe(404);
  expect((await admin.reports.medem({ month }))?.orders).toBe(0);
  await expect(admin.gold.reports.sales({ month, services: ["MEDEM"] })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  await expect(admin.gold.filtragem.run({ source: "crm", services: ["MEDEM"] })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  await expect(admin.gold.sales.orders.create({ ownerId: goldSeller, service: "MEDEM", details })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  await expect(admin.gold.sales.orders.update({ id: sale.id, ownerId: goldSeller, service: "MEDEM", details })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  const rejected = await admin.gold.sales.orders.importMany({ rows: [{ row: 1, sellerId: goldSeller, service: "MEDEM", serviceAuto: true, details }] });
  expect(rejected[0]).toMatchObject({ ok: false, error: 'Serviço "MEDEM" indisponível para este operador.' });
  const imported = await admin.gold.sales.orders.importMany({ rows: [{ row: 1, sellerId: goldSeller, service: "LUZ", details: { ...details, nif: "234567890", cpe: "PT0002000000000001XX" } }] });
  expect(imported[0]).toMatchObject({ ok: true, number: "GE-2026-0002" });
  await sql.executeMultiple(references);
  expect((await sql.execute("SELECT number FROM gold_sales ORDER BY id")).rows).toMatchObject([{ number: "GE-2026-0001" }, { number: "GE-2026-0002" }]);
  await admin.operatorStaff.link({ userId: "scoped-fixture", employeeId: meoScoped, operator: "meo" });
  expect((await scoped.operatorStaff.goldOptions()).options.map((row) => row.id)).toEqual([goldScoped]);
  await expect(scoped.gold.sales.orders.create({ ownerId: goldSeller, service: "LUZ", details })).rejects.toMatchObject({ code: "FORBIDDEN" });
  const ownGold = await scoped.gold.sales.orders.create({ service: "LUZ", details: { ...details, nif: "345678901", saleStatus: null, cpe: "PT0002000000000002XX" } });
  expect(ownGold.sellerId).toBe(goldScoped);
  expect(ownGold.status).toBe("NÃO CONVERTIDO");
  await sql.execute({ sql: "UPDATE gold_sales SET status='Em Fornecimento', details=json_set(details, '$.oldSupplier', 'Histórico') WHERE id=?", args: [ownGold.id] });
  await scoped.gold.sales.orders.update({ id: ownGold.id, service: "LUZ", details: { ...details, nif: "345678901", cpe: "PT0002000000000002XX", saleStatus: null, signatureDate: null } });
  expect((await scoped.gold.sales.orders.list())[0]).toMatchObject({ status: "Em Fornecimento", date: "2026-12-11", details: { oldSupplier: "Histórico" } });
  const historical = await admin.gold.sales.orders.importMany({ rows: [{ row: 1, sellerId: goldScoped, service: "LUZ", details: { ...details, nif: "345678901", cpe: "PT0002000000000002XX", saleStatus: "NÃO CONVERTIDO" }, defaulted: ["saleStatus"] }] });
  expect(historical[0]).toMatchObject({ ok: true, updated: true });
  expect((await scoped.gold.sales.orders.list())[0]?.status).toBe("Em Fornecimento");
  expect((await scoped.gold.sales.orders.list()).map((row) => row.id)).toEqual([ownGold.id]);
  expect((await admin.operatorStaff.account({ userId: "scoped-fixture" })).links).toHaveLength(2);
  await sql.execute({ sql: "UPDATE gold_sales SET seller_id=1 WHERE id=?", args: [sale.id] });
  await sql.execute({ sql: "UPDATE gold_clients SET owner_id=1 WHERE id=?", args: [sale.clientId] });
  expect((await admin.gold.sales.orders.list()).find((row) => row.id === sale.id)?.sellerId).toBe(1);
  expect((await scoped.gold.sales.orders.list()).map((row) => row.id)).toEqual([ownGold.id]);
  await admin.gold.sales.clients.update({ id: sale.clientId, ownerId: goldScoped, name: details.name, nif: details.nif, phone: details.contact });
  await admin.gold.sales.orders.update({ id: sale.id, ownerId: goldScoped, service: "LUZ", details });
  expect((await scoped.gold.sales.orders.list()).map((row) => row.id).sort()).toEqual([sale.id, ownGold.id]);


  // Um MEDEM histórico com o mesmo CPE não pode aparecer nem ser atualizado pelo Excel.
  const legacyDetails = { ...details, cpe: "PT0002000000000099XX" };
  const { rows: [legacySale] } = await sql.execute({ sql: "INSERT INTO gold_sales(number, client_id, seller_id, date, status, service, details, created_at) VALUES (?,?,?,'2026-12-30','CONVERTIDO','MEDEM',?,1) RETURNING id", args: ["GE-2026-0080", sale.clientId, goldSeller, JSON.stringify(legacyDetails)] });
  const legacyId = Number(legacySale.id);
  await sql.execute({ sql: "INSERT INTO gold_sale_status_history(sale_id,energy,status,changed_on,created_at) VALUES (?,'luz','Proposta MEDEM','2026-12-30',1)", args: [legacyId] });
  expect((await admin.gold.sales.orders.list()).map((row) => row.id)).not.toContain(legacyId);
  expect((await admin.gold.sales.clients.list()).find((row) => row.id === sale.clientId)).toMatchObject({ saleCount: 1, activeCount: 1, lastSale: "2026-12-11", saleSellers: String(goldScoped) });
  expect((await admin.gold.filtragem.run({ source: "crm" })).total).toBe(3);
  expect((await admin.gold.filtragem.options()).historyStatuses).not.toContain("Proposta MEDEM");
  await expect(admin.gold.sales.orders.history({ id: legacyId })).rejects.toMatchObject({ code: "NOT_FOUND" });
  await expect(admin.gold.sales.orders.update({ id: legacyId, ownerId: goldSeller, service: "LUZ", details })).rejects.toMatchObject({ code: "NOT_FOUND" });
  expect(await admin.gold.sales.orders.removeMany({ ids: [legacyId] })).toMatchObject({ count: 0 });
  await expect(admin.gold.sales.clients.remove({ id: sale.clientId })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  const matching = await admin.gold.sales.orders.importMany({ rows: [{ row: 1, sellerId: goldScoped, service: "LUZ", serviceAuto: true, details: legacyDetails }] });
  expect(matching[0]).toMatchObject({ ok: true, updated: false });
  expect((await sql.execute({ sql: "SELECT service FROM gold_sales WHERE id=?", args: [legacyId] })).rows[0]).toMatchObject({ service: "MEDEM" });

  const area = admin.commercialAreas;
  let clientMeo = "";
  let saleMeo = "";
  for (const brand of COMMERCIAL_BRANDS) {
    const sellerId = staff[brand];
    expect((await area.clients.list({ brand })).rows).toEqual([]);
    expect((await area.sales.list({ brand })).rows).toEqual([]);
    await expect(area.clients.save({ brand, sellerId: 1, name: "Ficha inválida", phone: "" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    const { id: clientId } = await area.clients.save({ brand, sellerId, name: `Cliente ${brand}`, phone: "" });
    const draft = { brand, clientId, sellerId, product: `Pacote ${brand}`, status: "Em análise" as const, date: "2026-12-10" };
    const { id } = await area.sales.save(draft);
    if (brand === "meo") { clientMeo = clientId; saleMeo = id; }
    await area.sales.save({ ...draft, id, status: "Ativa" });
    expect((await area.filter({ brand, product: brand, status: "Ativa" })).rows).toMatchObject([{ id, client: `Cliente ${brand}` }]);
    expect((await area.filter({ brand, to: "2026-11-30" })).rows).toEqual([]);
    expect((await area.summary({ brand, tab: "relatorios", month })).sellers).toMatchObject([{ sellerId, total: 1 }]);
  }
  const draft = { clientId: clientMeo, sellerId: staff.meo, product: "Pacote", status: "Ativa" as const, date: "2026-11-10" };
  await expect(area.sales.save({ ...draft, brand: "nos" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  await expect(area.sales.save({ ...draft, brand: "nos", sellerId: staff.nos })).rejects.toMatchObject({ code: "NOT_FOUND" });
  await expect(scoped.commercialAreas.sales.list({ brand: "nos" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  expect(await scoped.commercialAreas.employees({ brand: "meo", tab: "vendas" })).toMatchObject([{ id: meoScoped }]);
  expect((await scoped.commercialAreas.sales.list({ brand: "meo" })).rows).toEqual([]);
  await expect(scoped.commercialAreas.sales.save({ ...draft, brand: "meo" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  // Simula referências anteriores à separação e confirma que a reassociação é manual.
  await sql.execute({ sql: "UPDATE commercial_sales SET seller_id = 1 WHERE id=?", args: [saleMeo] });
  await sql.execute({ sql: "UPDATE commercial_clients SET owner_id = 1 WHERE id=?", args: [clientMeo] });
  expect((await area.sales.list({ brand: "meo" })).rows[0]).toMatchObject({ id: saleMeo, sellerId: 1 });
  expect((await scoped.commercialAreas.clients.list({ brand: "meo" })).rows).toEqual([]);
  await expect(scoped.commercialAreas.sales.save({ ...draft, brand: "meo", id: saleMeo, sellerId: meoScoped })).rejects.toMatchObject({ code: "NOT_FOUND" });
  await area.clients.save({ id: clientMeo, brand: "meo", sellerId: meoScoped, name: "Cliente meo", phone: "" });
  await area.sales.save({ ...draft, id: saleMeo, brand: "meo", sellerId: meoScoped, date: "2026-12-10" });
  expect((await scoped.commercialAreas.sales.list({ brand: "meo" })).rows).toMatchObject([{ id: saleMeo, sellerId: meoScoped }]);
  await area.sales.save({ ...draft, brand: "meo", sellerId: meoScoped });
  for (const tab of ["evolucao", "comparativo"] as const) {
    expect((await area.summary({ brand: "meo", tab, month })).rows.map((row) => row.month).sort()).toEqual(["2026-11", "2026-12"]);
  }
  await admin.operatorStaff.save({ ...staffInput, id: meoScoped, operator: "meo", name: "Gestor associado MEO", email: "scoped-fixture@example.invalid", status: "inativo" });
  expect((await scoped.commercialAreas.sales.list({ brand: "meo" })).rows).toEqual([]);
  await expect(scoped.commercialAreas.sales.save({ ...draft, sellerId: meoScoped, brand: "meo" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  await admin.users.update({ userId: "scoped-fixture", employeeId: null, role: "vendedor", permissions: { [goldModule("/vendas")]: { view: false, edit: true } } });
  await expect(scoped.gold.sales.orders.list()).rejects.toMatchObject({ code: "FORBIDDEN" });
  await expect(scoped.gold.sales.orders.create({ service: "LUZ", details })).rejects.toMatchObject({ code: "FORBIDDEN" });
  expect(await admin.reports.dashboard({ month })).toEqual(before);
  const nextIber = await admin.sales.orders.importMany({ rows: [{ row: 1, sellerId: 1, service: "LUZ", details: { ...details, name: "Iberdrola nova", nif: "456789012", w2l: true, saleStatus: "Em Fornecimento" } }] });
  expect(nextIber[0]).toMatchObject({ ok: true, number: "IB-2026-0002" });
  expect((await sql.execute("PRAGMA foreign_key_check")).rows).toEqual([]);
}, 20000);


test("the reference migration rolls back on collisions", async () => {
  const db = createClient({ url: "file::memory:" });
  try {
    await db.executeMultiple("CREATE TABLE sales (id INTEGER PRIMARY KEY, number TEXT); INSERT INTO sales VALUES (1,'VD-2026-0001'), (2,'IB-2026-0001'), (3,'VD-2025-0123');");
    await expect(db.executeMultiple(await migrationFile("iberdrola-sale-references"))).rejects.toThrow("em conflito");
    expect((await db.execute("SELECT number FROM sales ORDER BY id")).rows.map((row) => row.number)).toEqual(["VD-2026-0001", "IB-2026-0001", "VD-2025-0123"]);
    await db.execute("DELETE FROM sales WHERE id = 2");
    await db.executeMultiple(await migrationFile("iberdrola-sale-references"));
    expect((await db.execute("SELECT number FROM sales ORDER BY id")).rows.map((row) => row.number)).toEqual(["IB-2026-0001", "IB-2025-0123"]);
  } finally { db.close(); }
});


test("Gold LUZ tem o formulário da folha e reconhece os cabeçalhos na importação", () => {
  const fields = getSaleForm("LUZ", true)!;
  const headers = ["Nº Contrato", "Data do Contrato", "Nome do Cliente", "NIF", "Contacto", "Estado do NC", "Morada", "CPE", "Potência", "DDC", "FE", "Estado", "Observações", "Vendedor"];
  expect(fields.map((field) => field.label)).toEqual(headers.slice(0, -1));
  expect(fields.filter((field) => field.required).map((field) => field.key)).toEqual(["name", "nif", "contact", "cpe"]);
  const row = prepareRow(["C-001", "2026-12-10", "Cliente", "123456789", "910000001", "OK NOK", "Rua A", "PT0002000000000000XX", "6,9", "Sim", "Não", "CONVERTIDO", "", "Vendedor Gold"], autoMap(headers, true), 2, { gold: true, defaultService: "auto", defaultSellerId: null, today: "2026-12-20", employees: [{ id: 9, name: "Vendedor Gold", status: "ativo" }] });
  expect(row).toMatchObject({ error: null, service: "LUZ", seller: { id: 9 }, details: { signatureDate: "2026-12-10", ncStatus: "OK NOK", ddc: true, fe: false, saleStatus: "CONVERTIDO" } });
});


test("MEDEM faz parte do catálogo Iberdrola, mas não da Gold Energy", () => {
  expect(getServiceLabels(true)).toEqual(["LUZ", "GÁS", "DUAL", "SOLAR"]);
  expect(getServiceLabels()).toContain("MEDEM");
  expect(getSaleForm("MEDEM", true)).toBeNull();
  expect(getSaleForm("MEDEM")).not.toBeNull();
  const opts = { defaultService: "auto", defaultSellerId: 1, employees: [{ id: 1, name: "Vendedor", status: "ativo" }], today: "2026-12-25" };
  expect(prepareRow(["Medem"], ["service"], 2, { ...opts, gold: true }).error).toContain("indisponível");
  expect(prepareRow([], [], 2, { ...opts, defaultService: "MEDEM", gold: true }).error).toContain("indisponível");
  expect(prepareRow(["MEDEM"], ["service"], 2, opts).service).toBe("MEDEM");
});
