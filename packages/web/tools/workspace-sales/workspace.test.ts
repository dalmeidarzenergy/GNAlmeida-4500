import { describe, expect, test } from "bun:test";
import { effectivePermissions } from "../../src/api/permissions";
import { DEFAULT_WORKSPACE, fieldsFor, TYPE_KEY, workspaceSchema } from "../../src/api/shared/workspace-config";
import { autoMap, prepareRow, salesExcelRows } from "../../src/web/lib/sale-import";
import { areaFirstLink, supplierPanelLink, workspaceNavigation } from "../../src/web/lib/work-areas";

const fresh = () => structuredClone(DEFAULT_WORKSPACE);
const key = "custom_test-reference";

test("o painel contextual exige comercializador, Vendas e Painel, sem alterar o painel global", () => {
  const cfg = fresh();
  const linked = { id: "iber", label: "Equipa Iberdrola", parentId: "energia", supplier: "IBERDROLA" };
  const unlinked = { id: "outra", label: "Outra subárea", parentId: "energia", supplier: null };
  cfg.areas.push(linked, unlinked);
  cfg.menus["/vendas"].push(linked.id, unlinked.id);
  const all = effectivePermissions("diretor", null);
  expect(areaFirstLink(cfg, linked, all)).toBe("/painel?area=iber");
  expect(areaFirstLink(cfg, unlinked, all)).toBe("/vendas?area=outra");
  expect(areaFirstLink(cfg, linked, { ...all, painel: { view: false, edit: false } })).toBe("/vendas?area=iber");
  expect(supplierPanelLink(cfg, linked, { ...all, vendas: { view: false, edit: false } })).toBeUndefined();
  expect(workspaceNavigation("/painel", "area=iber", cfg).area).toEqual(linked);
  for (const search of ["", "area=", "area=outra", "area=desconhecida"]) {
    expect(workspaceNavigation("/painel", search, cfg).area).toBeUndefined();
  }
});

describe("Configuração das vendas", () => {
  test("aceita a configuração inicial e exige Vendas numa subárea de comercializador", () => {
    const cfg = fresh();
    expect(workspaceSchema.safeParse(cfg).success).toBe(true);
    cfg.areas.push({ id: "iber", label: "Equipa Iberdrola", parentId: "energia", supplier: "IBERDROLA" });
    expect(workspaceSchema.safeParse(cfg).success).toBe(false);
    cfg.menus["/vendas"].push("iber");
    expect(workspaceSchema.safeParse(cfg).success).toBe(true);
  });

  test("aplica regras independentes por serviço e tipo, sem ocultar campos protegidos", () => {
    const cfg = fresh();
    cfg.fields.push({ key, label: "Referência", kind: "text", archived: false });
    cfg.forms.push({ typeId: null, service: "LUZ", hidden: ["notes"], order: [key] });
    cfg.forms.push({ typeId: "empresarial", service: "LUZ", hidden: [], order: ["contractNumber"] });
    expect(workspaceSchema.safeParse(cfg).success).toBe(true);
    expect(fieldsFor(cfg, "LUZ", "residencial").map((f) => f.key)).not.toContain("notes");
    expect(fieldsFor(cfg, "LUZ", "residencial")[0].key).toBe(key);
    expect(fieldsFor(cfg, "LUZ", "empresarial").map((f) => f.key)).toContain("notes");
    expect(fieldsFor(cfg, "DUAL", "residencial")[0].key).not.toBe(key);
    for (const locked of ["nif", "cpe", "voltageLevel", "oldSupplier", "ddc"]) {
      cfg.forms[0].hidden = [locked];
      expect(workspaceSchema.safeParse(cfg).success).toBe(false);
    }
  });

  test("conserva identificadores e zeros no percurso exportação → importação", () => {
    const cfg = fresh();
    cfg.suppliers.push("ENERGIA TESTE");
    cfg.fields.push({ key, label: "Referência antiga", kind: "text", archived: false });
    const [headers, row] = salesExcelRows([{
      number: "VD-2025-0001", supplier: "ENERGIA TESTE", service: "LUZ", sellerId: 4, sellerName: "Pessoa QA",
      clientName: "Cliente QA", clientNif: "900000001", clientPhone: "012345678", date: "2025-01-17", status: "Em Fornecimento",
      details: { [TYPE_KEY]: "empresarial", [key]: "0007", cpe: "PT9999000000000000QA" },
    }], cfg);
    cfg.fields[0].label = "Referência nova";
    cfg.types[1].label = "Empresa";
    const mapping = autoMap(headers.map(String), cfg);
    const options = { config: cfg, defaultService: "auto", defaultSellerId: null, employees: [{id: 4, name: "Nome atualizado", status: "ativo"}], today: "2026-11-29" };
    const parsed = prepareRow(row, mapping, 2, options);
    expect(parsed.error).toBeNull();
    expect(parsed).toMatchObject({ saleNumber: "VD-2025-0001", supplier: "ENERGIA TESTE", typeId: "empresarial", service: "LUZ", seller: { id: 4 }, details: { [key]: "0007", contact: "012345678", saleStatus: "Em Fornecimento" } });
    expect(prepareRow(row, mapping, 2, { ...options, fixedSupplier: "IBERDROLA" }).error).toContain("inválido nesta vista");
  });
});
