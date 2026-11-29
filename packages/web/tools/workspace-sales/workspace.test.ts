import { describe, expect, test } from "bun:test";
import { effectivePermissions } from "../../src/api/permissions";
import { canUseSaleService, companyKind, DEFAULT_WORKSPACE, fieldsFor, operatorKeys, serviceLabel, TYPE_KEY, workspaceSchema } from "../../src/api/shared/workspace-config";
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

const telecomConfig = () => {
  const cfg = fresh();
  cfg.suppliers.push("MEO", "NOS", "Nova Fibra");
  cfg.companyKinds["NOVA FIBRA"] = "operador";
  cfg.telecomServices.push({ id: "tel-fibra", label: "Net e TV", operators: ["MEO", "Nova Fibra"], archived: false });
  return cfg;
};

test("carrega documentos anteriores e classifica empresas com possibilidade de correção", () => {
  const { companyKinds, telecomServices, ...legacy } = telecomConfig();
  const cfg = workspaceSchema.parse(legacy);
  expect(cfg.telecomServices).toEqual([]);
  expect(companyKind(cfg, "meo")).toBe("operador");
  expect(companyKind(cfg, "Nova Fibra")).toBe("comercializador");
  expect(companyKind(cfg, "IBERDROLA")).toBe("comercializador");
  cfg.companyKinds.MEO = "comercializador";
  expect(operatorKeys(cfg)).not.toContain("MEO");
});

test("um botão aceite apenas em operadores atribuídos continua identificável depois de arquivado", () => {
  const cfg = telecomConfig();
  expect(workspaceSchema.safeParse(cfg).success).toBe(true);
  const allowed = (company: string, service = "tel-fibra") => canUseSaleService(cfg, company, service);
  expect(allowed("Nova Fibra")).toBe(true);
  expect(allowed("MEO")).toBe(true);
  expect(allowed("NOS")).toBe(false);
  expect(allowed("IBERDROLA")).toBe(false);
  expect(allowed("MEO", "LUZ")).toBe(false);
  expect(allowed("MEO", "tel-outro")).toBe(false);
  const keys = fieldsFor(cfg, "tel-fibra", null).map((f) => f.key);
  expect(keys).toContain("saleStatus");
  for (const key of ["cpe", "cui", "campaign", "w2lCallDate"]) expect(keys).not.toContain(key);
  cfg.telecomServices[0].archived = true;
  expect(allowed("MEO")).toBe(false);
  expect(serviceLabel(cfg, "tel-fibra")).toBe("Net e TV");
  cfg.telecomServices[0].operators.push("IBERDROLA");
  expect(workspaceSchema.safeParse(cfg).success).toBe(false);
});

test("Excel preserva o botão de telecom depois de o renomear e não infere LUZ para um operador", () => {
  const config = telecomConfig();
  const [header, cells] = salesExcelRows([{ number: "TEST", supplier: "MEO", service: "tel-fibra", sellerId: 4, sellerName: "QA", clientName: "Cliente teste", clientNif: "900000002", clientPhone: "912345678", date: "2025-01-01", status: "Prospeção", details: {} }], config);
  const mapping = autoMap(header.map(String), config);
  const opts = { config, defaultService: "auto", defaultSellerId: null, employees: [{ id: 4, name: "QA", status: "ativo" }], today: "2026-11-29" };
  config.telecomServices[0].label = "Internet e TV";
  expect(prepareRow(cells, mapping, 2, opts)).toMatchObject({ service: "tel-fibra", error: null });
  cells[mapping.indexOf("saleNumber")] = null;
  cells[mapping.indexOf("service")] = null;
  expect(prepareRow(cells, mapping, 2, opts).error).toContain("Indique um serviço de telecomunicações");
  cells[mapping.indexOf("service")] = "Internet e TV";
  expect(prepareRow(cells, mapping, 2, opts)).toMatchObject({ service: "tel-fibra", error: null });
  cells[mapping.indexOf("supplier")] = "NOS";
  expect(prepareRow(cells, mapping, 2, opts).error).toContain("não está disponível");
});
