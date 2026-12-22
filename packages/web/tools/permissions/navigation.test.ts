import { expect, test } from "bun:test";
import { MODULE_KEYS, NON_NAV_LABELS, ROLE_KEYS, defaultsForRole, effectivePermissions } from "../../src/api/permissions";
import { NAV, canAccess, firstAccessiblePage, navItems, permissionKey } from "../../src/shared/navigation";

test("the same navigation tree supplies the permission keys for every profile", () => {
  const items = [...navItems()];
  expect(new Set(items.map((item) => item.to)).size).toBe(items.length);
  const keys = new Set(items.map(permissionKey));
  expect(MODULE_KEYS.filter((key) => !keys.has(key))).toEqual(Object.keys(NON_NAV_LABELS));
  for (const role of ROLE_KEYS) {
    const permissions = defaultsForRole(role);
    for (const item of items) {
      expect(permissions[permissionKey(item)]).toBeDefined();
      expect(canAccess(item.to, permissions)).toBe(permissions[permissionKey(item)].view);
    }
  }
});

test("a new subtab creates its own key without a second permission entry", () => {
  const item = { to: "/energia/novo-servico", label: "Novo serviço" };
  const groups = [{ group: "Energia", items: [], groups: [{ group: "Novos serviços", items: [item] }] }];
  expect([...navItems(groups)].map(permissionKey)).toEqual(["page:/energia/novo-servico"]);
});

test("existing overrides and linked tabs keep their meaning", () => {
  const permissions = effectivePermissions("vendedor", {
    "clientes-a-tratar": { view: false, edit: true, readOnly: true },
  });
  expect(permissions["clientes-a-tratar"]).toEqual({ view: false, edit: false, readOnly: true });
  expect(permissions.agenda.edit).toBe(true);
  expect(canAccess("/clientes-a-tratar", permissions)).toBe(false);
  expect(canAccess("/reports-venda", permissions)).toBe(false);
  expect(canAccess("/vendas/importar", permissions)).toBe(true);
  expect(canAccess("/venda/42", permissions)).toBe(true);
});

test("recent pages keep their initial visibility and respect individual overrides", () => {
  const routes = ["/telecomunicacoes/meo", "/telecomunicacoes/nos", "/telecomunicacoes/vodafone", "/seguranca/prosegur"];
  for (const role of ROLE_KEYS) {
    const defaults = defaultsForRole(role);
    for (const path of routes) expect(canAccess(path, defaults)).toBe(true);
    expect(canAccess("/energia/gold-energy", defaults)).toBe(role === "admin");
  }
  const permissions = effectivePermissions("admin", {
    "page:/telecomunicacoes/meo": { view: false, edit: true },
    "page:/seguranca/prosegur": { view: false, edit: false },
  });
  expect(canAccess("/telecomunicacoes/meo/", permissions)).toBe(false);
  expect(canAccess("/telecomunicacoes/nos", permissions)).toBe(true);
  expect(canAccess("/seguranca/prosegur", permissions)).toBe(false);
  expect(canAccess("/seguranca", permissions)).toBe(false);
  expect(permissions["page:/telecomunicacoes/meo"].edit).toBe(false);
});

test("the default destination comes from the first visible menu item", () => {
  expect(NAV.slice(0, 3).map((group) => group.group)).toEqual(["Painel", "Agenda", "Energia"]);
  const permissions = effectivePermissions("admin", { painel: { view: false, edit: false } });
  expect(canAccess("/", permissions)).toBe(false);
  expect(firstAccessiblePage(permissions)).toBe("/agenda");
  const empty = effectivePermissions("admin", Object.fromEntries(MODULE_KEYS.map((key) => [key, { view: false, edit: false }])));
  expect(firstAccessiblePage(empty)).toBeUndefined();
});