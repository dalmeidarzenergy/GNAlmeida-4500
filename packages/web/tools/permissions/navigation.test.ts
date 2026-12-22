import { expect, test } from "bun:test";
import { MODULE_KEYS, NON_NAV_LABELS, ROLE_KEYS, defaultsForRole, effectivePermissions } from "../../src/api/permissions";
import { COMMERCIAL_BRANDS, COMMERCIAL_TAB_IDS, commercialModule, commercialPath } from "../../src/shared/commercial-areas";
import { NAV, canAccess, firstAccessiblePage, navItems, permissionKey, isNavItemActive } from "../../src/shared/navigation";
import { OPERATORS, employeeModule, employeePath } from "../../src/shared/operators";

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

test("each commercial brand has independent tab permissions", () => {
  const admin = defaultsForRole("admin");
  const seller = defaultsForRole("vendedor");
  for (const brand of COMMERCIAL_BRANDS) {
    for (const tab of COMMERCIAL_TAB_IDS) {
      expect(canAccess(commercialPath(brand, tab), admin)).toBe(true);
      expect(canAccess(commercialPath(brand, tab), seller)).toBe(false);
      expect(admin[commercialModule(brand, tab)].edit).toBe(tab === "clientes" || tab === "vendas");
    }
    expect(canAccess(`${commercialPath(brand, "painel")}/desconhecida`, admin)).toBe(false);
  }
  const permissions = effectivePermissions("admin", {
    "page:/telecomunicacoes/meo": { view: false, edit: true },
    "page:/seguranca/prosegur": { view: false, edit: false },
  });
  expect(canAccess("/telecomunicacoes/meo/", permissions)).toBe(false);
  expect(canAccess("/telecomunicacoes/nos", permissions)).toBe(true);
  expect(canAccess("/seguranca/prosegur", permissions)).toBe(false);
  expect(canAccess("/seguranca", permissions)).toBe(true);
  expect(canAccess("/seguranca", seller)).toBe(false);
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

test("the employee tabs retain their order and separate CRM and RH permissions", () => {
  expect([...navItems()].filter(({ to }) => to.startsWith("/funcionarios")).map(permissionKey)).toEqual(OPERATORS.map(employeeModule));
  const onlyNos = effectivePermissions("vendedor", { [employeeModule("nos")]: { view: true, edit: true } });
  expect(OPERATORS.filter((operator) => canAccess(employeePath(operator), onlyNos))).toEqual(["nos"]);
  expect(canAccess(commercialPath("nos", "vendas"), onlyNos)).toBe(false);
  const item = [...navItems()].find(({ to }) => to === commercialPath("nos", "vendas"))!;
  expect(isNavItemActive(item, item.to)).toBe(true);
  expect(isNavItemActive(item, commercialPath("nos", "painel"))).toBe(false);
});
