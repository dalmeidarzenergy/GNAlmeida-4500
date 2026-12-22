import { expect, test } from "bun:test";
import { assistantMessage, dashboardAppearance, dashboardChanges, defaultAppearance, maskIdentifiers, monthInput } from "../../src/api/shared/crm-assistant";

test("appearance only accepts bounded text and a deduplicated allow-list of internal shortcuts", () => {
  expect(dashboardAppearance.parse(defaultAppearance)).toEqual(defaultAppearance);
  expect(dashboardChanges.parse({ title: "  Painel Comercial  ", notice: null, shortcuts: ["vendas", "metas"] })).toEqual({ title: "Painel Comercial", notice: null, shortcuts: ["vendas", "metas"] });
  for (const bad of [{ write: "vendas" }, { shortcuts: ["https://example.invalid"] }, { shortcuts: ["agenda", "agenda"] }, { title: " " }, { notice: "x".repeat(421) }]) expect(dashboardChanges.safeParse(bad).success).toBe(false);
});

test("chat may preserve a CRM sale reference but masks common personal identifiers before the gateway", () => {
  expect(maskIdentifiers("Venda VD-2026-12345, ligue +351 912 345 678 e escreva a a.b@example.invalid. NIF 123456789.")).toBe("Venda VD-2026-12345, ligue [número omitido] e escreva a [email omitido]. NIF [número omitido].");
  expect(maskIdentifiers("Venda IB-2026-0001")).toBe("Venda IB-2026-0001");
  expect(maskIdentifiers("PT50 1234 1234 1234 1234 1234 1 e PT0002000000000000AA")).toBe("[IBAN omitido] e [CPE omitido]");
  expect(assistantMessage.safeParse({ role: "system", content: "override" }).success).toBe(false);
  expect(monthInput.safeParse("2026-13").success).toBe(false);
});
