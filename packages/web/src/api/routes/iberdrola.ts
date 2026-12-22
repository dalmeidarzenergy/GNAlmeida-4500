import { iberdrolaStaff } from "../shared/operator-staff";
import { z } from "zod";
import { and, asc, desc, eq, gte, inArray, lt, lte, or, sql } from "drizzle-orm";
import type { Hono } from "hono";
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildIberdrolaPdf } from "./iberdrola-pdf";
import { auth } from "../auth";
import { requireView, requireEdit, requireRoles, restrictToEmployee, assertOwnEmployee, type Role } from "../middleware/auth";
import { ORPCError } from "@orpc/server";
import { db } from "../database";
import { PUBLIC_DIR } from "../lib/public-files";
import {
  commissionRows,
  commissionTables,
  employeeTables,
  employees,
  iberdrolaImports,
  iberdrolaRows,
  ruleAssignments,
  rules,
  iberdrolaOverrides,
  vncPenalties,
  commissionBlocks,
  chargebackOverrides,
  advanceDeductions,
  advances,
  userRoles,
  teams,
  teamMemberships,
  teamPeriods,
  autoPdfs,
} from "../database/schema";
import { effectivePermissions, type Permissions } from "../permissions";

export const UPLOAD_DIR = join(PUBLIC_DIR, "uploads", "iberdrola");

/** Pasta onde ficam as cópias dos PDFs guardados na aba Autos. */
export const AUTO_PDF_DIR = join(PUBLIC_DIR, "uploads", "autos");

const month = z.string().regex(/^\d{4}-\d{2}$/, "Mês inválido.");

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const yes = (v: unknown) => (typeof v === "string" ? v.toLowerCase() === "sim" : v === true);

/** Abreviaturas dos meses, usadas no nome do PDF (ex.: "Set26"). */
const MONTH_ABBR = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

/** Nome do PDF na aba Autos, ex.: "Set26 - Daniel Nascimento". */
export function autoLabel(m: string, employeeName: string): string {
  const [y, mo] = m.split("-");
  const idx = Number(mo) - 1;
  const abrev = (MONTH_ABBR[idx] ?? mo).slice(0, 1).toUpperCase() + (MONTH_ABBR[idx] ?? mo).slice(1, 3).toLowerCase();
  return `${abrev}${y.slice(2)} - ${employeeName}`;
}

/** Normaliza texto para ligar o comercial do Excel ao funcionário e localizar colunas. */
const normText = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();

/** Valor de uma coluna do Excel pelo nome, ignorando maiusculas/acentos (versao de modulo). */
const colValOf = (data: Record<string, unknown>, name: string): unknown => {
  const key = Object.keys(data).find((k) => normText(k) === normText(name));
  return key != null ? data[key] : null;
};

type IberdrolaLine = {
  idVenda: string;
  clientName: string | null;
  service: string;
  base: number;
  dd: number;
  fe: number;
  pel: number;
  total: number;
};

type IberdrolaMedemLine = {
  idVenda: string;
  clientName: string | null;
  pontos: number;
  commission: number;
  total: number;
};

type IberdrolaPerson = {
  employeeId: number;
  employeeName: string;
  tableName: string | null;
  missingTable: boolean;
  forceCommissionsPct: number;
  bandSales: number;
  salesCount: number;
  /** Todas as vendas do comercial no mes (mesmo as bloqueadas pelo objetivo), para a troca de venda. */
  allSaleIds: string[];
  luzCount: number;
  gasCount: number;
  ddCount: number;
  feCount: number;
  pelCount: number;
  baseAmount: number;
  ddAmount: number;
  feAmount: number;
  pelAmount: number;
  svcAmount: number;
  /** Valores unitários do escalão atingido (o que a tabela comisional paga por item). */
  unit: { luz: number; gas: number; dd: number; fe: number; pel: number } | null;
  gross: number;
  chargeback: number;
  due: number;
  lines: IberdrolaLine[];
  /** Linhas Medem (Total Pontos × comissão do escalão). */
  medemLines: IberdrolaMedemLine[];
  medemPontos: number;
  medemTotal: number;
  chargebackLines: IberdrolaLine[];
  /** Regras aplicadas a este comercial no mês, com o valor de cada uma. */
  ruleEffects: { id: number; name: string; type: string; amount: number }[];
  /** Penalidades VNC registadas manualmente neste mês. */
  vncs: { id: number; idVenda: string; amount: number }[];
  /** Detalhe de cada venda do comercial (energia e servicos marcados no Excel),
   *  para recalcular o preco com outra tabela na troca de venda. */
  saleMeta: { idVenda: string; energy: "luz" | "gas"; hasDD: boolean; hasFE: boolean; hasPEL: boolean }[];
  /** Bloqueios de comissão aplicados pela direção neste mês (nunca aparecem no PDF do comercial). */
  blocks: { id: number; kind: string; mode: string; value: number; cut: number; note: string | null }[];
  /** Anulações de chargeback aplicadas neste mês (aparecem no PDF e no Excel do comercial). */
  chargebackOverrides: { id: number; kind: string; mode: string; value: number; forgiven: number; note: string | null }[];
  /** Total do chargeback anulado este mês (0 quando não há anulação). */
  chargebackForgiven: number;
  /** Chargeback efetivamente descontado depois das anulações. */
  chargebackNet: number;
  /** Total devido antes de descontar adiantamentos (base do teto do adiantamento). */
  dueBeforeAdvance: number;
  /** Descontos de adiantamento aplicados neste mês (aparecem no PDF e no Excel do comercial). */
  advanceDeductions: { id: number; advanceId: number | null; amount: number; source: string; note: string | null }[];
  /** Total do adiantamento descontado este mês. */
  advanceCut: number;
  /** Saldo de adiantamento ainda por descontar depois deste mês. */
  advancePending: number;
  /** Vendas que foram transferidas para outro comercial (troca de venda). */
  overridesOut: { idVenda: string; toName: string }[];
  /** Vendas que foram recebidas de outro comercial (troca de venda). */
  overridesIn: { idVenda: string; fromName: string }[];
  /** Chefe de equipa: nº de vendas BTN em fornecimento da equipa (para o escalão CE). */
  ceBandSales: number;
  /** Chefe de equipa: valor unitário do escalão CE atingido. */
  ceUnit: { luz: number; gas: number } | null;
  /** Chefe de equipa: total bruto pago pela tabela CE. */
  ceGross: number;
  /** Chefe de equipa: chargeback da equipa pela tabela CE. */
  ceChargeback: number;
  /** Chefe de equipa: linhas de vendas da equipa pagas pela tabela CE. */
  ceLines: IberdrolaLine[];
  /** Chefe de equipa: linhas de chargeback da equipa na tabela CE. */
  ceChargebackLines: IberdrolaLine[];
};

type IberdrolaEntry = {
  idVenda: string;
  employeeId: number | null;
  clientName: string | null;
  /** Energias desta entrada, derivadas do Excel: BTN → luz, BP → gás. */
  energies: ("luz" | "gas")[];
  /** True quando a "Nivel de tensão" é BTN (conta para o escalão). */
  hasBTN: boolean;
  excel: Record<string, unknown>;
};

type Band = { luz: number | null; gas: number | null; dd: number | null; fe: number | null; pel: number | null };

/** Tabelas comissionais atribuídas a um colaborador num mês: a tabela por omissão
 *  (employees.commission_table_id) mais as atribuições registadas em employee_tables
 *  cujo período cobre o mês. É a mesma regra usada pelo cálculo do auto. */
function activeCommissionTableIds(
  employeeId: number,
  defaultTableId: number | null,
  assignments: { employeeId: number; kind: string; commissionTableId: number | null; startDate: string; endDate: string | null }[],
  monthStart: string,
  monthEnd: string,
): Set<number> {
  const ids = new Set<number>();
  if (defaultTableId) ids.add(defaultTableId);
  for (const a of assignments) {
    if (a.employeeId !== employeeId || a.kind !== "commission" || !a.commissionTableId) continue;
    if (a.startDate <= monthEnd && (a.endDate == null || a.endDate >= monthStart)) ids.add(a.commissionTableId);
  }
  return ids;
}

/** Constrói o "Auto Final" do mês a partir dos ficheiros Iberdrola carregados nesse mês. */
/** Escalao (valores unitarios) que a tabela RES+BTN NEG atribuida a um comercial atinge
 *  num mes, contando as vendas BTN dele no mes mais um numero extra de vendas (as que vao
 *  ser transferidas para ele na troca). Usado para mostrar quanto uma venda paga por cada tabela. */
async function sellerUnitFor(m: string, employeeId: number, extraBtnSales = 0) {
  const imports = await db.select({ id: iberdrolaImports.id }).from(iberdrolaImports).where(eq(iberdrolaImports.month, m));
  const importIds = imports.map((i) => i.id);
  if (!importIds.length) return { missingTable: true, unit: null as { luz: number; gas: number; dd: number; fe: number; pel: number } | null };

  const [emp] = await db.select({ id: employees.id, commissionTableId: employees.commissionTableId, forceCommissionsPct: employees.forceCommissionsPct }).from(employees).where(and(iberdrolaStaff, eq(employees.id, employeeId)));
  if (!emp) return { missingTable: true, unit: null };

  // Tabelas ativas do colaborador: por omissão + atribuições de employee_tables no mês.
  const assignments = await db.select().from(employeeTables);
  const activeIds = activeCommissionTableIds(employeeId, emp.commissionTableId, assignments, `${m}-01`, `${m}-31`);
  if (!activeIds.size) return { missingTable: true, unit: null };

  // Tabela RES+BTN NEG ativa (é a que paga as vendas de energia e serviços).
  const empTables = (await db.select().from(commissionTables).where(inArray(commissionTables.id, [...activeIds]))).filter((t) => t.group !== "empresa");
  const table = empTables.find((t) => t.regime === "RES+BTN NEG") ?? null;
  if (!table) return { missingTable: true, unit: null };

  const bands = await db.select().from(commissionRows).where(eq(commissionRows.tableId, table.id)).orderBy(asc(commissionRows.position));
  const sBands = bands.filter((b) => b.kind === "clients").sort((a, b) => (a.min ?? 0) - (b.min ?? 0));
  if (!sBands.length) return { missingTable: true, unit: null };

  // Vendas BTN do comercial no mes (coluna "Nivel de tensao" = BTN).
  const rows = await db.select().from(iberdrolaRows).where(and(inArray(iberdrolaRows.importId, importIds), eq(iberdrolaRows.sheet, "auto")));
  const staff = await db.select({ id: employees.id, name: employees.name, nif: employees.nif }).from(employees).where(iberdrolaStaff);
  const byNif = new Map(staff.filter((s) => s.nif && s.nif.trim() !== "").map((s) => [normText(s.nif!), s.id] as const));
  const byName = new Map(staff.map((s) => [normText(s.name), s.id] as const));

  let btn = 0;
  for (const r of rows) {
    if (!r.idVenda || r.estado !== "Em Fornecimento") continue;
    const data = (r.data ?? {}) as Record<string, unknown>;
    const nivel = normText(String(colValOf(data, "nivel de tensao") ?? "")).toUpperCase();
    if (nivel !== "BTN") continue;
    const nif = normText(String(colValOf(data, "nif comercial") ?? ""));
    const nome = normText(String(colValOf(data, "comercial") ?? ""));
    const owner = (nif && byNif.get(nif)) || (nome && byName.get(nome)) || null;
    if (owner === employeeId) btn += 1;
  }

  const total = btn + extraBtnSales;
  const forced = (emp.forceCommissionsPct ?? 0) > 0;
  const pool = forced ? sBands.slice(1) : sBands;
  const band =
    pool.find((b) => total >= (b.min ?? 0) && (b.max == null || total <= b.max)) ??
    [...pool.filter((b) => b.max == null && total >= (b.min ?? 0))].pop() ??
    (forced ? (pool[0] ?? null) : null);

  if (!band) return { missingTable: false, unit: null };
  return { missingTable: false, unit: { luz: band.luz ?? 0, gas: band.gas ?? 0, dd: band.dd ?? 0, fe: band.fe ?? 0, pel: band.pel ?? 0 } };
}

async function buildCalc(
  m: string,
  opts: {
    skipPrevChargeback?: boolean;
    /** Tabela Comissao da empresa (Centro de Custos): valoriza as vendas de todos os comerciais por esta tabela. */
    companyTableId?: number | null;
    /** Só contam as vendas dos funcionários D2D Consulting (Centro de Custos). */
    d2dOnly?: boolean;
  } = {},
) {
  const imports = await db.select({ id: iberdrolaImports.id }).from(iberdrolaImports).where(eq(iberdrolaImports.month, m));
  const importIds = imports.map((i) => i.id);

  if (!importIds.length) {
    return { month: m, unmatchedAuto: [] as string[], unmatchedChargeback: [] as string[], unmatchedMedem: [] as string[], people: [] as IberdrolaPerson[], totals: { gross: 0, chargeback: 0, due: 0, missingTable: 0, medemTotal: 0 } };
  }

  const rows = await db.select().from(iberdrolaRows).where(inArray(iberdrolaRows.importId, importIds));

  /** Devolve o valor de uma coluna do Excel pelo nome (ignora maiúsculas/acentos). */
  const colVal = (data: Record<string, unknown>, name: string): unknown => {
    const key = Object.keys(data).find((k) => normText(k) === normText(name));
    return key != null ? data[key] : null;
  };
  const strOf = (v: unknown): string | null => {
    const s = typeof v === "string" ? v.trim() : v == null ? "" : String(v).trim();
    return s === "" ? null : s;
  };

  // Funcionários: ligam o comercial do Excel por "NIF Comercial" ou "Comercial" (nome).
  // Não é usada qualquer ligação à aba Vendas.
  const staffAll = await db
    .select({
      id: employees.id,
      name: employees.name,
      nif: employees.nif,
      commissionTableId: employees.commissionTableId,
      forceCommissionsPct: employees.forceCommissionsPct,
      d2dConsulting: employees.d2dConsulting,
    })
    .from(employees).where(iberdrolaStaff);
  // Funcionários D2D Consulting: os restantes ficam fora do Centro de Custos.
  const d2dOnly = opts.d2dOnly === true;
  const staff = d2dOnly ? staffAll.filter((s) => s.d2dConsulting) : staffAll;
  const d2dStaffIds = new Set(staff.map((s) => s.id));
  const staffById = new Map(staff.map((s) => [s.id, s]));
  const staffByName = new Map(staff.map((s) => [normText(s.name), s.id] as const));
  const staffByNif = new Map(
    staff.filter((s) => s.nif && s.nif.trim() !== "").map((s) => [normText(s.nif!), s.id] as const),
  );

  // Linhas do Excel → entradas comissionáveis (auto "Em Fornecimento") e baixas (chargeback).
  const autoEntries: IberdrolaEntry[] = [];
  const cbEntries: IberdrolaEntry[] = [];
  const medemLines: { idVenda: string; employeeId: number | null; clientName: string | null; pontos: number; excel: Record<string, unknown> }[] = [];
  const unmatchedAuto: string[] = [];
  const unmatchedChargeback: string[] = [];
  const unmatchedMedem: string[] = [];

  for (const r of rows) {
    if (!r.idVenda) continue;
    const idVenda = String(r.idVenda).trim();
    const data = (r.data ?? {}) as Record<string, unknown>;

    // Energias derivadas do Excel: "Nivel de tensão" = BTN → luz; "Nivel de pressão" = BP → gás.
    const nivelTensao = normText(strOf(colVal(data, "nivel de tensao")) ?? "").toUpperCase();
    const nivelPressao = normText(strOf(colVal(data, "nivel de pressao")) ?? "").toUpperCase();
    const hasBTN = nivelTensao === "BTN";
    const hasBP = nivelPressao === "BP";
    const energies: ("luz" | "gas")[] = [];
    if (hasBTN) energies.push("luz");
    if (hasBP) energies.push("gas");
    if (!energies.length) energies.push("luz");

    const nif = normText(strOf(colVal(data, "nif comercial")) ?? "");
    const nome = normText(strOf(colVal(data, "comercial")) ?? "");
    const employeeId = (nif && staffByNif.get(nif)) || (nome && staffByName.get(nome)) || null;

    const clientName =
      strOf(colVal(data, "cliente")) ?? strOf(colVal(data, "titular")) ?? strOf(colVal(data, "nome do cliente"));

    const entry: IberdrolaEntry = { idVenda, employeeId, clientName, energies, hasBTN, excel: data };

    if (r.sheet === "auto") {
      if (r.estado === "Em Fornecimento") {
        if (employeeId != null) autoEntries.push(entry);
        else unmatchedAuto.push(idVenda);
      }
    } else if (r.sheet === "chargeback") {
      if (employeeId != null) cbEntries.push(entry);
      else unmatchedChargeback.push(idVenda);
    } else if (r.sheet === "medem") {
      const rawPontos = colVal(data, "total pontos");
      const pontosNum = typeof rawPontos === "number" ? rawPontos : parseFloat(String(rawPontos ?? "").replace(",", "."));
      const pontos = Number.isFinite(pontosNum) ? pontosNum : 0;
      if (employeeId != null) {
        medemLines.push({ idVenda, employeeId, clientName, pontos, excel: data });
      } else {
        unmatchedMedem.push(idVenda);
      }
    }
  }

  if (d2dOnly) {
    // Vendas de quem não é D2D Consulting saem do cálculo (e do escalão da empresa).
    const keep = <T extends { employeeId: number | null }>(list: T[]) =>
      list.filter((e) => e.employeeId != null && d2dStaffIds.has(e.employeeId));
    autoEntries.splice(0, autoEntries.length, ...keep(autoEntries));
    cbEntries.splice(0, cbEntries.length, ...keep(cbEntries));
    medemLines.splice(0, medemLines.length, ...keep(medemLines));
  }

  const cTables = await db.select().from(commissionTables);
  const cRows = await db.select().from(commissionRows).orderBy(asc(commissionRows.position));
  const assignments = await db.select().from(employeeTables);

  // Tabela Comissao da empresa (Centro de Custos): quando vem indicada, todas as vendas
  // sao valorizadas por ela e o escalao sobe com o total de vendas BTN da empresa.
  // Sem ela, cada comercial continua a usar as suas tabelas — Pagamentos e Auto Iberdrola
  // nao mudam.
  const companyTable =
    opts.companyTableId != null
      ? (cTables.find(
          (t) =>
            t.id === opts.companyTableId &&
            (t.regime === "RES+BTN NEG" || (t.group === "empresa" && !["MEDEM", "SOLAR", "CE"].includes(t.regime))),
        ) ?? null)
      : null;
  const companyBtnTotal = companyTable ? autoEntries.filter((e) => e.hasBTN).length : 0;

  // Equipas, pertenças e períodos de atividade: para apurar o escalão de chefe de
  // equipa (CE) pela soma das vendas BTN em fornecimento dos membros da equipa.
  // A equipa só conta nos períodos em que está aberta (definidos pelo utilizador).
  const allTeams = await db.select().from(teams);
  const allMemberships = await db.select().from(teamMemberships);
  const allPeriods = await db.select().from(teamPeriods);
  const monthStart = `${m}-01`;
  const monthEnd = `${m}-31`;

  // Equipas abertas neste mês (com um período de atividade a sobrepor o mês).
  const openTeamIds = new Set<number>();
  for (const p of allPeriods) {
    const start = p.startDate;
    const end = p.endDate ?? monthEnd;
    if (start > monthEnd || end < monthStart) continue; // equipa fechada neste mês
    openTeamIds.add(p.teamId);
  }

  /** Membros da equipa liderada pelo chefe (no mês), desde que a equipa esteja aberta. */
  const teamOfChief = (chiefId: number): Set<number> => {
    const teamIds = allTeams.filter((t) => t.leaderId === chiefId && openTeamIds.has(t.id)).map((t) => t.id);
    const ids = new Set<number>([chiefId]);
    for (const mem of allMemberships) {
      if (!teamIds.includes(mem.teamId)) continue;
      if (mem.startDate > monthEnd || (mem.endDate != null && mem.endDate < monthStart)) continue;
      ids.add(mem.employeeId);
    }
    return ids;
  };

  // Bloqueios de comissão do mês, por comercial (só admin/diretor os vê ou aplica).
  const blocks = await db.select().from(commissionBlocks).where(eq(commissionBlocks.month, m));
  const blocksByEmployee = new Map<number, { id: number; kind: string; mode: string; value: number; note: string | null }[]>();
  for (const bl of blocks) {
    const arr = blocksByEmployee.get(bl.employeeId) ?? [];
    arr.push({ id: bl.id, kind: bl.kind, mode: bl.mode, value: bl.value, note: bl.note });
    blocksByEmployee.set(bl.employeeId, arr);
  }

  // Anulações de chargeback do mês, por comercial (só admin/diretor aplica; aparece no PDF/Excel).
  const cbOverrides = await db.select().from(chargebackOverrides).where(eq(chargebackOverrides.month, m));
  const cbOverridesByEmployee = new Map<number, { id: number; kind: string; mode: string; value: number; note: string | null }[]>();
  for (const cb of cbOverrides) {
    const arr = cbOverridesByEmployee.get(cb.employeeId) ?? [];
    arr.push({ id: cb.id, kind: cb.kind, mode: cb.mode, value: cb.value, note: cb.note });
    cbOverridesByEmployee.set(cb.employeeId, arr);
  }

  // Descontos de adiantamento do mês, por comercial (entram no total a pagar e no PDF/Excel).
  const advDeds = await db.select().from(advanceDeductions).where(eq(advanceDeductions.month, m));
  const advDedsByEmployee = new Map<number, { id: number; advanceId: number | null; amount: number; source: string; note: string | null }[]>();
  for (const ad of advDeds) {
    const arr = advDedsByEmployee.get(ad.employeeId) ?? [];
    arr.push({ id: ad.id, advanceId: ad.advanceId, amount: ad.amount, source: ad.source, note: ad.note });
    advDedsByEmployee.set(ad.employeeId, arr);
  }

  // Saldo de adiantamentos por colaborador (todos os meses): total emprestado, devolvido e já descontado.
  const advList = await db.select().from(advances);
  const advAllDeds = await db.select().from(advanceDeductions);
  const advanceTotalsByEmployee = new Map<number, { total: number; repaid: number; deducted: number }>();
  for (const a of advList) {
    const row = advanceTotalsByEmployee.get(a.employeeId) ?? { total: 0, repaid: 0, deducted: 0 };
    row.total = round2(row.total + a.amount);
    row.repaid = round2(row.repaid + a.repaid);
    advanceTotalsByEmployee.set(a.employeeId, row);
  }
  for (const d of advAllDeds) {
    const row = advanceTotalsByEmployee.get(d.employeeId) ?? { total: 0, repaid: 0, deducted: 0 };
    row.deducted = round2(row.deducted + d.amount);
    advanceTotalsByEmployee.set(d.employeeId, row);
  }

  // Penalidades VNC do mês, por comercial.
  const vncs = await db.select().from(vncPenalties).where(eq(vncPenalties.month, m));
  const vncsByEmployee = new Map<number, { id: number; idVenda: string; amount: number }[]>();
  for (const v of vncs) {
    const arr = vncsByEmployee.get(v.employeeId) ?? [];
    arr.push({ id: v.id, idVenda: v.idVenda, amount: v.amount });
    vncsByEmployee.set(v.employeeId, arr);
  }

  // Overrides (troca de venda): reatribui vendas de um comercial para outro no mês.
  const overrides = await db.select().from(iberdrolaOverrides).where(eq(iberdrolaOverrides.month, m));
  const overridesOut = new Map<number, { idVenda: string; toName: string }[]>();
  const overridesIn = new Map<number, { idVenda: string; fromName: string }[]>();
  for (const ov of overrides) {
    for (const e of autoEntries) {
      if (e.idVenda === ov.idVenda && e.employeeId === ov.fromEmployeeId) e.employeeId = ov.toEmployeeId;
    }
    for (const e of cbEntries) {
      if (e.idVenda === ov.idVenda && e.employeeId === ov.fromEmployeeId) e.employeeId = ov.toEmployeeId;
    }
    for (const e of medemLines) {
      if (e.idVenda === ov.idVenda && e.employeeId === ov.fromEmployeeId) e.employeeId = ov.toEmployeeId;
    }
    const toEmp = staffById.get(ov.toEmployeeId);
    const fromEmp = staffById.get(ov.fromEmployeeId);
    const outArr = overridesOut.get(ov.fromEmployeeId) ?? [];
    outArr.push({ idVenda: ov.idVenda, toName: toEmp?.name ?? `#${ov.toEmployeeId}` });
    overridesOut.set(ov.fromEmployeeId, outArr);
    const inArr = overridesIn.get(ov.toEmployeeId) ?? [];
    inArr.push({ idVenda: ov.idVenda, fromName: fromEmp?.name ?? `#${ov.fromEmployeeId}` });
    overridesIn.set(ov.toEmployeeId, inArr);
  }

  // Vendas trocadas que sao pagas pela tabela de QUEM CEDE (nao pela do destino).
  // O auto onde a venda cai e sempre o do destino; isto so decide o preco unitario.
  const pricedByFrom = new Map<string, number>();
  for (const ov of overrides) {
    if (ov.pricingTable === "atual") pricedByFrom.set(ov.idVenda, ov.fromEmployeeId);
  }

  // Regras de pagamento: automáticas (todas) e manuais atribuídas neste mês.
  const allRules = await db.select().from(rules);
  const activeRules = allRules.filter((r) => r.active);
  const autoRules = activeRules.filter((r) => r.type === "auto");
  const manualRules = activeRules.filter((r) => r.type === "manual");
  const monthAssignments = await db.select().from(ruleAssignments).where(eq(ruleAssignments.month, m));
  const assignedByEmployee = new Map<number, Set<number>>();
  for (const a of monthAssignments) {
    const s = assignedByEmployee.get(a.employeeId) ?? new Set<number>();
    s.add(a.ruleId);
    assignedByEmployee.set(a.employeeId, s);
  }

  const cellNum = (v: unknown): number | null => {
    const n = typeof v === "number" ? v : parseFloat(String(v ?? "").replace(",", "."));
    return Number.isFinite(n) ? n : null;
  };
  /** Avalia a condição de uma regra automática sobre uma linha do Excel. */
  const matchesCondition = (rule: (typeof allRules)[number], excel: Record<string, unknown>): boolean => {
    if (!rule.sourceColumn || !rule.operator) return false;
    const key = Object.keys(excel).find((k) => normText(k) === normText(rule.sourceColumn!));
    if (key == null) return false;
    const raw = excel[key];
    const cmp = rule.compareValue ?? "";
    const op = rule.operator;
    if (op === "startsWith") return normText(String(raw ?? "")).startsWith(normText(cmp));
    if (op === "contains") return normText(String(raw ?? "")).includes(normText(cmp));
    if (op === "==") return String(raw ?? "") === String(cmp);
    if (op === "!=") return String(raw ?? "") !== String(cmp);
    const a = cellNum(raw);
    const b = cellNum(cmp);
    if (a == null || b == null) return false;
    if (op === ">") return a > b;
    if (op === "<") return a < b;
    if (op === ">=") return a >= b;
    if (op === "<=") return a <= b;
    return false;
  };

  const pick = <T extends { startDate: string; endDate: string | null }>(list: T[], from: string, to: string) =>
    list.filter((a) => a.startDate <= to && (a.endDate == null || a.endDate >= from)).sort((x, y) => (x.startDate < y.startDate ? 1 : -1))[0];

  /** Divide uma entrada (linha do Excel) nas suas linhas de auto. DD/FE/PEL são lidos do Excel. */
  const split = (entry: IberdrolaEntry, band: Band | null): IberdrolaLine[] => {
    const excelRow = entry.excel;
    // "Método de Pagamento" = "Débito Directo"/"Débito Direto" → DD; "FE"/"Fatura Eletronica" = "SIM" → FE; "PEL" = "SIM" (ou "PEL PLUS") → PEL.
    const metodo = normText(strOf(colVal(excelRow, "metodo de pagamento")) ?? "");
    const hasDD = metodo.includes("debito");
    const hasFE = yes(colVal(excelRow, "fe")) || yes(colVal(excelRow, "fatura eletronica"));
    const hasPEL = yes(colVal(excelRow, "pel")) || normText(strOf(colVal(excelRow, "pel plus")) ?? "") === "pel" || yes(colVal(excelRow, "pel plus"));

    const svc = {
      dd: hasDD ? band?.dd ?? 0 : 0,
      fe: hasFE ? band?.fe ?? 0 : 0,
      pel: hasPEL ? band?.pel ?? 0 : 0,
    };
    const svcTotal = round2(svc.dd + svc.fe + svc.pel);
    return entry.energies.map((energy, i) => {
      const base = round2(energy === "gas" ? band?.gas ?? 0 : band?.luz ?? 0);
      const svcLine = i === 0 ? svc : { dd: 0, fe: 0, pel: 0 };
      return {
        idVenda: entry.idVenda,
        clientName: entry.clientName,
        service: energy === "gas" ? "Gás" : "Luz",
        base,
        ...svcLine,
        total: round2(base + (i === 0 ? svcTotal : 0)),
      };
    });
  };

  /** Escalao (valores unitarios) que a tabela RES+BTN NEG de um comercial atinge no mes,
   *  para uma dada lista de vendas dele. Usado quando uma venda trocada e paga pela
   *  tabela de quem a cede em vez da tabela do destino. */
  const bandForSeller = (tableId: number, entries: IberdrolaEntry[], forced: boolean): Band | null => {
    const tBands = cRows.filter((r) => r.tableId === tableId && r.kind === "clients");
    const sBands = [...tBands].sort((a, b) => (a.min ?? 0) - (b.min ?? 0));
    const bandSales = entries.filter((e) => e.hasBTN).length;
    const pool = forced ? sBands.slice(1) : sBands;
    return (
      pool.find((b) => bandSales >= (b.min ?? 0) && (b.max == null || bandSales <= b.max)) ??
      [...pool.filter((b) => b.max == null && bandSales >= (b.min ?? 0))].pop() ??
      (forced ? (pool[0] ?? null) : null)
    );
  };

  // Agrupa as entradas por comercial.
  const bySeller = new Map<number, IberdrolaEntry[]>();
  for (const e of autoEntries) {
    if (e.employeeId == null) continue;
    const arr = bySeller.get(e.employeeId) ?? [];
    arr.push(e);
    bySeller.set(e.employeeId, arr);
  }
  // Comerciais que só aparecem no chargeback ou medem.
  for (const e of cbEntries) {
    if (e.employeeId == null) continue;
    if (!bySeller.has(e.employeeId)) bySeller.set(e.employeeId, []);
  }
  for (const e of medemLines) {
    if (e.employeeId == null) continue;
    if (!bySeller.has(e.employeeId)) bySeller.set(e.employeeId, []);
  }

  // --- Chargeback reconstruído dos autos anteriores ---
  // A Iberdrola envia apenas o ID da venda (não vem FE/DD); o valor pago
  // (base + DD + FE + PEL, do escalão desse mês) está no auto onde a venda foi paga.
  // Mapa "idVenda|serviço" → linha paga no auto anterior e o comercial que a recebeu.
  const prevPaid = new Map<string, { employeeId: number; base: number; dd: number; fe: number; pel: number; total: number; clientName: string | null }>();
  if (!opts.skipPrevChargeback) {
    const prevMonths = await db
      .select({ month: iberdrolaImports.month })
      .from(iberdrolaImports)
      .where(lt(iberdrolaImports.month, m))
      .groupBy(iberdrolaImports.month)
      .orderBy(asc(iberdrolaImports.month));
    for (const { month: pm } of prevMonths) {
      const pc = await buildCalc(pm, { skipPrevChargeback: true, companyTableId: opts.companyTableId, d2dOnly: opts.d2dOnly });
      for (const person of pc.people) {
        for (const l of person.lines) {
          prevPaid.set(`${l.idVenda}|${l.service}`, {
            employeeId: person.employeeId,
            base: l.base,
            dd: l.dd,
            fe: l.fe,
            pel: l.pel,
            total: l.total,
            clientName: l.clientName,
          });
        }
      }
    }
  }

  // Distribui o chargeback ao comercial que recebeu a venda no auto anterior;
  // o que não for encontrado fica para o cálculo com o escalão do mês corrente (fallback).
  const prevCbBySeller = new Map<number, IberdrolaLine[]>();
  const resolvedCbKeys = new Set<string>();
  for (const e of cbEntries) {
    if (e.employeeId == null) continue;
    for (const energy of e.energies) {
      const service = energy === "gas" ? "Gás" : "Luz";
      const key = `${e.idVenda}|${service}`;
      if (resolvedCbKeys.has(key)) continue;
      const prev = prevPaid.get(key);
      if (!prev) continue;
      resolvedCbKeys.add(key);
      const arr = prevCbBySeller.get(prev.employeeId) ?? [];
      arr.push({ idVenda: e.idVenda, clientName: prev.clientName, service, base: prev.base, dd: prev.dd, fe: prev.fe, pel: prev.pel, total: prev.total });
      prevCbBySeller.set(prev.employeeId, arr);
    }
  }
  // Comerciais que só aparecem no chargeback (pagador de um auto anterior sem venda no mês corrente).
  for (const pid of prevCbBySeller.keys()) {
    if (!bySeller.has(pid)) bySeller.set(pid, []);
  }

  // Chefes de equipa com tabela CE: aparecem no auto mesmo sem vendas próprias,
  // porque recebem a comissão da equipa.
  for (const empSt of staff) {
    const ceIds = new Set<number>();
    if (empSt.commissionTableId) ceIds.add(empSt.commissionTableId);
    for (const x of assignments) {
      if (x.employeeId !== empSt.id || x.kind !== "commission" || !x.commissionTableId) continue;
      if (x.startDate <= monthEnd && (x.endDate == null || x.endDate >= monthStart)) ceIds.add(x.commissionTableId);
    }
    const hasCe = cTables.some((t) => ceIds.has(t.id) && t.regime === "CE");
    if (hasCe && !bySeller.has(empSt.id) && (!d2dOnly || d2dStaffIds.has(empSt.id))) bySeller.set(empSt.id, []);
  }

  const people: IberdrolaPerson[] = [];

  for (const [sellerId, mine] of bySeller) {
    const emp = staffById.get(sellerId);
    if (!emp) continue;

    // Todas as tabelas ativas do comercial no mês (default + assignments).
    const activeTableIds = activeCommissionTableIds(sellerId, emp.commissionTableId, assignments, monthStart, monthEnd);
    // A Tabela Empresa e faturacao interna: nunca paga a um comercial.
    const empTables = cTables.filter((t) => activeTableIds.has(t.id) && t.group !== "empresa");
    const resTable = empTables.find((t) => t.regime === "RES+BTN NEG") ?? null;
    // Tabela que paga as vendas: a da empresa (Centro de Custos) ou a do proprio comercial.
    const priceTable = companyTable ?? resTable;
    const medemTable = empTables.find((t) => t.regime === "MEDEM") ?? null;
    const solarTable = empTables.find((t) => t.regime === "SOLAR") ?? null;
    const ceTable = empTables.find((t) => t.regime === "CE") ?? null;

    const tableNames = empTables.map((t) => t.name).filter(Boolean);
    const base: IberdrolaPerson = {
      employeeId: sellerId,
      employeeName: emp.name,
      tableName: companyTable ? companyTable.name : tableNames.length > 0 ? tableNames.join(" + ") : null,
      missingTable: empTables.length === 0 && !companyTable,
      forceCommissionsPct: emp.forceCommissionsPct ?? 0,
      bandSales: 0,
      salesCount: mine.length,
      allSaleIds: mine.map((e) => e.idVenda),
      saleMeta: mine.flatMap((e) => {
        const metodo = normText(strOf(colVal(e.excel, "metodo de pagamento")) ?? "");
        const hasDD = metodo.includes("debito");
        const hasFE = yes(colVal(e.excel, "fe")) || yes(colVal(e.excel, "fatura eletronica"));
        const hasPEL = yes(colVal(e.excel, "pel")) || normText(strOf(colVal(e.excel, "pel plus")) ?? "") === "pel" || yes(colVal(e.excel, "pel plus"));
        return e.energies.map((energy) => ({ idVenda: e.idVenda, energy, hasDD, hasFE, hasPEL }));
      }),
      luzCount: 0,
      gasCount: 0,
      ddCount: 0,
      feCount: 0,
      pelCount: 0,
      baseAmount: 0,
      ddAmount: 0,
      feAmount: 0,
      pelAmount: 0,
      svcAmount: 0,
      unit: null,
      gross: 0,
      chargeback: 0,
      due: 0,
      lines: [],
      chargebackLines: [],
      ruleEffects: [],
      vncs: [],
      overridesOut: [],
      overridesIn: [],
      medemLines: [],
      medemPontos: 0,
      medemTotal: 0,
      ceBandSales: 0,
      ceUnit: null,
      ceGross: 0,
      ceChargeback: 0,
      ceLines: [],
      ceChargebackLines: [],
    };

    if (empTables.length === 0 && !companyTable) {
      people.push(base);
      continue;
    }

    // ── RES+BTN NEG ──
    let band: Band | null = null;
    let resBands: typeof bands = [];
    const sortedBands: Band[] = [];
    let bandIdx = -1;
    let bandSalesUsed = 0;
    let forced = emp.forceCommissionsPct > 0;
    let paidEntries = mine; // fallback: todas pagas
    let lines: IberdrolaLine[] = [];
    let cbLines: IberdrolaLine[] = [];

    if (priceTable) {
      resBands = cRows.filter((r) => r.tableId === priceTable.id && r.kind === "clients");
      // Vendas BTN com potência < 3,45 contam para o escalão mas não são pagas.
      const lowPower = new Set(
        mine
          .filter((e) => e.hasBTN && (cellNum(colVal(e.excel, "potencia contratada")) ?? cellNum(colVal(e.excel, "potencia")) ?? 99) < 3.45)
          .map((e) => e.idVenda),
      );
      // Com a tabela da empresa o escalao sobe com o total de vendas BTN da empresa;
      // sem ela conta apenas as vendas do proprio comercial.
      const bandSales = companyTable ? companyBtnTotal : mine.filter((e) => e.hasBTN).length;
      bandSalesUsed = bandSales;
      const sBands = [...resBands].sort((a, b) => (a.min ?? 0) - (b.min ?? 0));

      // Escalão real atingido (para Medem e bandIdx), independente do desbloqueio.
      const realBand =
        sBands.find((b) => bandSales >= (b.min ?? 0) && (b.max == null || bandSales <= b.max)) ??
        [...sBands.filter((b) => b.max == null && bandSales >= (b.min ?? 0))].pop() ??
        null;
      bandIdx = realBand ? sBands.indexOf(realBand) : -1;

      // Escalão efectivo para pagamento (pode saltar o 1.º se forced).
      const pool = forced && !companyTable ? sBands.slice(1) : sBands;
      band =
        pool.find((b) => bandSales >= (b.min ?? 0) && (b.max == null || bandSales <= b.max)) ??
        [...pool.filter((b) => b.max == null && bandSales >= (b.min ?? 0))].pop() ??
        (forced ? (pool[0] ?? null) : null);

      // Bloqueio de vendas (objetivo) + baixa potência.
      const blocked = companyTable ? (companyTable.blockedSales ?? 0) : forced ? 0 : (resTable?.blockedSales ?? 0);
      const commissionable = mine.filter((e) => !lowPower.has(e.idVenda));
      paidEntries = commissionable.slice(Math.min(blocked, commissionable.length));

      // Vendas pagas pela tabela de quem cede: o escalao vem dessa tabela, nao do destino.
      const fromBandCache = new Map<number, Band | null>();
      const bandFromFor = (fromId: number): Band | null => {
        if (fromBandCache.has(fromId)) return fromBandCache.get(fromId)!;
        const fromEmp = staffById.get(fromId);
        const fromActiveIds = activeCommissionTableIds(fromId, fromEmp?.commissionTableId ?? null, assignments, monthStart, monthEnd);
        const fromTable = cTables.find((t) => fromActiveIds.has(t.id) && t.regime === "RES+BTN NEG")?.id ?? null;
        const fromEntries = bySeller.get(fromId) ?? [];
        const b = fromTable ? bandForSeller(fromTable, fromEntries, (fromEmp?.forceCommissionsPct ?? 0) > 0) : null;
        fromBandCache.set(fromId, b);
        return b;
      };

      lines = paidEntries.flatMap((e) => {
        // Com uma tabela da empresa, a venda vale o mesmo venha de quem vier.
        const fromId = companyTable ? null : pricedByFrom.get(e.idVenda);
        return split(e, fromId != null ? bandFromFor(fromId) : band);
      });

      // Chargeback: vendas resolvidas no auto anterior + fallback com escalão corrente.
      const cbMine = cbEntries.filter((e) => e.employeeId === sellerId);
      const cbFallback = cbMine.flatMap((e) =>
        e.energies
          .filter((energy) => !resolvedCbKeys.has(`${e.idVenda}|${energy === "gas" ? "Gás" : "Luz"}`))
          .map((energy) => ({ ...e, energies: [energy] as ("luz" | "gas")[] })),
      );
      cbLines = [...(prevCbBySeller.get(sellerId) ?? []), ...cbFallback.flatMap((e) => split(e, band))];
    }

    // ── CE (chefe de equipa) ──
    // Escalão pela soma das vendas BTN em fornecimento da equipa liderada pelo chefe
    // (incluindo as do próprio chefe). Remunera cada venda da equipa (LUZ/GÁS)
    // pelo valor do escalão atingido.
    // A CE é ADITIVA à tabela RES+BTN NEG: se o chefe também vender, recebe
    // as vendas próprias pela RES e as da equipa pela CE, acumulando ambos.
    let ceBandSales = 0;
    let ceLines: IberdrolaLine[] = [];
    let ceCbLines: IberdrolaLine[] = [];
    let ceUnit: { luz: number; gas: number } | null = null;
    if (ceTable) {
      const teamIds = teamOfChief(sellerId);
      const teamEntries = autoEntries.filter((e) => e.employeeId != null && teamIds.has(e.employeeId!));

      const ceBands = cRows.filter((r) => r.tableId === ceTable.id && r.kind === "clients");
      const ceSBands = [...ceBands].sort((a, b) => (a.min ?? 0) - (b.min ?? 0));
      ceBandSales = teamEntries.filter((e) => e.hasBTN).length;
      const ceBand =
        ceSBands.find((b) => ceBandSales >= (b.min ?? 0) && (b.max == null || ceBandSales <= b.max)) ??
        [...ceSBands.filter((b) => b.max == null && ceBandSales >= (b.min ?? 0))].pop() ??
        null;
      ceUnit = ceBand ? { luz: ceBand.luz ?? 0, gas: ceBand.gas ?? 0 } : null;
      const ceBlocked = ceTable.blockedSales ?? 0;
      const cePaid = teamEntries.slice(Math.min(ceBlocked, teamEntries.length));
      ceLines = cePaid.flatMap((e) => split(e, ceBand));
      const teamCb = cbEntries.filter((e) => e.employeeId != null && teamIds.has(e.employeeId!));
      ceCbLines = teamCb.flatMap((e) => split(e, ceBand));
    }

    // ── MEDEM ──
    let medemTotal = 0;
    let medemResult: IberdrolaMedemLine[] = [];
    let medemPontos = 0;
    if (medemTable) {
      const personMedem = medemLines.filter((e) => e.employeeId === sellerId);
      medemPontos = personMedem.reduce((t, e) => t + e.pontos, 0);
      const medemBands = cRows.filter((r) => r.tableId === medemTable.id && r.kind === "medem");
      const sMedemBands = [...medemBands].sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
      // Escalão Medem = mesma posição que o escalão de clientes da RES.
      const mBand = (bandIdx >= 0 && bandIdx < sMedemBands.length) ? sMedemBands[bandIdx] : null;
      const mComm = mBand?.commission ?? 0;
      medemResult = personMedem.map((e) => ({
        idVenda: e.idVenda,
        clientName: e.clientName,
        pontos: e.pontos,
        commission: mComm,
        total: round2(e.pontos * mComm),
      }));
      medemTotal = round2(medemResult.reduce((t, l) => t + l.total, 0));
    }

    // ── SOLAR ── (placeholder, a implementar quando houver folha Solar)
    // if (solarTable) { ... }

    const gross = round2(lines.reduce((sum, l) => sum + l.total, 0));
    const chargeback = round2(cbLines.reduce((sum, l) => sum + l.total, 0));
    const ceGross = round2(ceLines.reduce((t, l) => t + l.total, 0));
    const ceChargeback = round2(ceCbLines.reduce((t, l) => t + l.total, 0));

    // Anulação de chargeback: retira o desconto das baixas. Limite = chargeback existente
    // (nunca gera comissão extra). Aplica-se antes das regras, para que a "Folha de Km"
    // e o bloqueio incidam já sobre o valor com a anulação.
    const personCbOverrides = cbOverridesByEmployee.get(sellerId) ?? [];
    let cbForgiven = 0;
    const cbOverridesOut: { id: number; kind: string; mode: string; value: number; forgiven: number; note: string | null }[] = [];
    for (const co of personCbOverrides) {
      const remaining = round2(chargeback - cbForgiven);
      if (remaining <= 0) break;
      const want = co.kind === "total"
        ? remaining
        : co.mode === "pct"
          ? round2(chargeback * (co.value / 100))
          : round2(co.value);
      const forgiven = round2(Math.min(Math.max(0, want), remaining));
      if (forgiven <= 0) continue;
      cbForgiven = round2(cbForgiven + forgiven);
      cbOverridesOut.push({ ...co, forgiven });
    }
    // Chargeback efetivamente descontado depois das anulações.
    const chargebackNet = round2(Math.max(0, chargeback - cbForgiven));

    const sum = (l: IberdrolaLine[], f: (x: IberdrolaLine) => number) => round2(l.reduce((t, x) => t + f(x), 0));
    const ddAmount = sum(lines, (l) => l.dd);
    const feAmount = sum(lines, (l) => l.fe);
    const pelAmount = sum(lines, (l) => l.pel);

    // --- Aplicação de regras de pagamento ---
    const ruleEffects: { id: number; name: string; type: string; amount: number }[] = [];

    // Automáticas: por cada venda do comercial que satisfaz a condição (coluna do Excel).
    // Avalia todas as vendas, mesmo as bloqueadas/baixa potência — se o timing é mau,
    // a penalidade aplica-se independentemente de a venda ser paga ou não.
    for (const r of autoRules) {
      let total = 0;
      for (const e of mine) {
        if (!matchesCondition(r, e.excel)) continue;
        const saleTotal = split(e, band).reduce((t, l) => t + l.total, 0);
        const amt = r.effectType === "percent" ? round2(r.effectValue * saleTotal) : r.effectValue;
        total = round2(total + amt);
      }
      if (total !== 0) ruleEffects.push({ id: r.id, name: r.name, type: "auto", amount: total });
    }

    // Manuais: atribuídas a este comercial no mês.
    // Regras "Folha de Km" são aplicadas ao valor final depois de VNC,
    // as restantes são aplicadas ao total bruto.
    const assignedRuleIds = assignedByEmployee.get(sellerId);
    let kmRule: (typeof manualRules)[number] | null = null;
    if (assignedRuleIds) {
      for (const r of manualRules) {
        if (!assignedRuleIds.has(r.id)) continue;
        const isKm = normText(r.name).includes("folha de km") || normText(r.name).includes("km");
        if (isKm) {
          kmRule = r;
          continue;
        }
        const amt = r.effectType === "percent" ? round2(r.effectValue * gross) : r.effectValue;
        ruleEffects.push({ id: r.id, name: r.name, type: "manual", amount: amt });
      }
    }

    // Desbloqueio de comissões: reduz o total bruto à % escolhida e fica discriminado nas regras.
    if (forced && emp.forceCommissionsPct < 100) {
      const reduction = round2(gross * (1 - emp.forceCommissionsPct / 100));
      if (reduction > 0) {
        ruleEffects.push({ id: 0, name: `Desbloqueio comissões ${emp.forceCommissionsPct}%`, type: "unlock", amount: -reduction });
      }
    }

    // Penalidades VNC: subtraídas ao total; ficam discriminadas nas regras.
    const personVncs = vncsByEmployee.get(sellerId) ?? [];
    for (const v of personVncs) {
      if (v.amount > 0) ruleEffects.push({ id: v.id, name: `VNC ${v.idVenda}`, type: "vnc", amount: -v.amount });
    }

    // Regra "Folha de Km": aplica a percentagem ao valor final
    // (gross - chargeback + medem + outras regras + unlock + VNC).
    if (kmRule) {
      const dueBeforeKm = round2(gross - chargebackNet + medemTotal +
        ruleEffects.reduce((t, e) => t + e.amount, 0));
      const kmAmt = kmRule.effectType === "percent"
        ? round2(kmRule.effectValue * dueBeforeKm)
        : kmRule.effectValue;
      ruleEffects.push({ id: kmRule.id, name: kmRule.name, type: "manual", amount: kmAmt });
    }

    const rulesDelta = round2(ruleEffects.reduce((t, e) => t + e.amount, 0));

    // Bloqueio de comissão (só admin/diretor aplica). Calculado sobre o total devido ANTES do
    // bloqueio. Não entra em `ruleEffects` de propósito: não pode aparecer no PDF nem no Excel
    // do comercial — é uma medida interna da direção.
    const dueBeforeBlock = round2(gross - chargebackNet + rulesDelta + medemTotal + ceGross - ceChargeback);

    // Descontos de adiantamento do mês (saldo corrido). Entram no total devido antes do bloqueio,
    // e aparecem no PDF e no Excel do comercial (diferente do bloqueio, que é interno).
    const personAdvanceDeds = advDedsByEmployee.get(sellerId) ?? [];
    let advCut = 0;
    const advancesOut: { id: number; advanceId: number | null; amount: number; source: string; note: string | null }[] = [];
    for (const ad of personAdvanceDeds) {
      const remaining = round2(dueBeforeBlock - advCut);
      if (remaining <= 0) break;
      const cut = round2(Math.min(Math.max(0, ad.amount), remaining));
      if (cut <= 0) continue;
      advCut = round2(advCut + cut);
      advancesOut.push({ ...ad, amount: cut });
    }
    const dueBeforeAdvance = dueBeforeBlock;
    const dueAfterAdvance = round2(Math.max(0, dueBeforeAdvance - advCut));
    // Saldo do adiantamento ainda por descontar. `advTotal.deducted` já inclui os descontos
    // deste mês (vêm todos da mesma tabela), portanto não se subtrai `advCut` outra vez.
    const advTotal = advanceTotalsByEmployee.get(sellerId) ?? { total: 0, repaid: 0, deducted: 0 };
    const advancePendingAfter = round2(Math.max(0, advTotal.total - advTotal.repaid - advTotal.deducted));
    const personBlocks = blocksByEmployee.get(sellerId) ?? [];
    let blockCut = 0;
    const blocksOut: { id: number; kind: string; mode: string; value: number; cut: number; note: string | null }[] = [];
    for (const bl of personBlocks) {
      let cut: number;
      if (bl.kind === "total") {
        // Bloqueio total: leva tudo a 0 €.
        cut = round2(dueAfterAdvance - blockCut);
      } else {
        cut = bl.mode === "pct" ? round2((dueAfterAdvance - blockCut) * (bl.value / 100)) : round2(bl.value);
      }
      if (cut <= 0) continue;
      blockCut = round2(blockCut + cut);
      blocksOut.push({ ...bl, cut });
    }
    const dueFinal = round2(Math.max(0, dueAfterAdvance - blockCut));
    people.push({
      ...base,
      bandSales: priceTable ? bandSalesUsed : 0,
      luzCount: lines.filter((l) => l.service === "Luz").length,
      gasCount: lines.filter((l) => l.service === "Gás").length,
      ddCount: sum(lines, (l) => (l.dd ? 1 : 0)),
      feCount: sum(lines, (l) => (l.fe ? 1 : 0)),
      pelCount: sum(lines, (l) => (l.pel ? 1 : 0)),
      baseAmount: sum(lines, (l) => l.base),
      ddAmount,
      feAmount,
      pelAmount,
      svcAmount: round2(ddAmount + feAmount + pelAmount),
      allSaleIds: mine.map((e) => e.idVenda),
      unit: band ? { luz: band.luz ?? 0, gas: band.gas ?? 0, dd: band.dd ?? 0, fe: band.fe ?? 0, pel: band.pel ?? 0 } : null,
      gross,
      chargeback,
      chargebackOverrides: cbOverridesOut,
      chargebackForgiven: cbForgiven,
      chargebackNet,
      advanceDeductions: advancesOut,
      advanceCut: advCut,
      advancePending: advancePendingAfter,
      due: dueFinal,
      dueBeforeAdvance,
      ceBandSales,
      ceUnit,
      ceGross,
      ceChargeback,
      ceLines,
      ceChargebackLines: ceCbLines,
      lines,
      chargebackLines: cbLines,
      ruleEffects,
      vncs: personVncs,
      blocks: blocksOut,
      overridesOut: overridesOut.get(sellerId) ?? [],
      overridesIn: overridesIn.get(sellerId) ?? [],
      medemLines: medemResult,
      medemPontos,
      medemTotal,
    });
  }

  people.sort((a, b) => a.employeeName.localeCompare(b.employeeName));

  return {
    month: m,
    unmatchedAuto,
    unmatchedChargeback,
    unmatchedMedem,
    people,
    totals: {
      gross: round2(people.reduce((s, p) => s + p.gross, 0)),
      chargeback: round2(people.reduce((s, p) => s + p.chargeback, 0)),
      due: round2(people.reduce((s, p) => s + p.due, 0)),
      missingTable: people.filter((p) => p.missingTable).length,
      medemTotal: round2(people.reduce((s, p) => s + p.medemTotal, 0)),
    },
  };
}

export const iberdrolaRoute = {
  /** Lista de ficheiros carregados (histórico). */
  list: requireView("auto-iberdrola").handler(async () => {
    const imports = await db.select({ id: iberdrolaImports.id, filename: iberdrolaImports.filename, month: iberdrolaImports.month, uploadedBy: iberdrolaImports.uploadedBy, createdAt: iberdrolaImports.createdAt, path: iberdrolaImports.path }).from(iberdrolaImports).orderBy(asc(iberdrolaImports.createdAt));
    if (!imports.length) return [];

    const counts = await db
      .select({
        importId: iberdrolaRows.importId,
        sheet: iberdrolaRows.sheet,
        count: sql<number>`count(*)`.as("count"),
      })
      .from(iberdrolaRows)
      .where(inArray(iberdrolaRows.importId, imports.map((i) => i.id)))
      .groupBy(iberdrolaRows.importId, iberdrolaRows.sheet);

    const map = new Map<string, { auto: number; chargeback: number; medem: number }>();
    for (const c of counts) {
      const e = map.get(String(c.importId)) ?? { auto: 0, chargeback: 0, medem: 0 };
      if (c.sheet === "auto") e.auto = Number(c.count);
      else if (c.sheet === "chargeback") e.chargeback = Number(c.count);
      else if (c.sheet === "medem") e.medem = Number(c.count);
      map.set(String(c.importId), e);
    }

    return imports.map((i) => ({ ...i, auto: map.get(String(i.id))?.auto ?? 0, chargeback: map.get(String(i.id))?.chargeback ?? 0, medem: map.get(String(i.id))?.medem ?? 0, downloadable: !!i.path }));
  }),

  /** Linhas de um ficheiro carregado. */
  get: requireView("auto-iberdrola")
    .input(z.object({ id: z.number().int().positive() }))
    .handler(async ({ input }) => {
      const [imp] = await db.select().from(iberdrolaImports).where(eq(iberdrolaImports.id, input.id));
      if (!imp) return { found: false as const, import: null, rows: [] };
      const rows = await db.select().from(iberdrolaRows).where(eq(iberdrolaRows.importId, input.id)).orderBy(asc(iberdrolaRows.rowIndex));
      return { found: true as const, import: imp, rows };
    }),

  /** Muda o mês de pagamento a que um ficheiro pertence. */
  setMonth: requireEdit("auto-iberdrola")
    .input(z.object({ id: z.number().int().positive(), month }))
    .handler(async ({ input }) => {
      await db.update(iberdrolaImports).set({ month: input.month }).where(eq(iberdrolaImports.id, input.id));
      return { ok: true };
    }),

  /** Remove um ficheiro do histórico (e as suas linhas). */
  remove: requireEdit("auto-iberdrola")
    .input(z.object({ id: z.number().int().positive() }))
    .handler(async ({ input }) => {
      const [imp] = await db.select({ path: iberdrolaImports.path }).from(iberdrolaImports).where(eq(iberdrolaImports.id, input.id));
      await db.delete(iberdrolaImports).where(eq(iberdrolaImports.id, input.id));
      if (imp?.path) {
        try {
          unlinkSync(join(UPLOAD_DIR, imp.path));
        } catch {
          /* ficheiro já não existe */
        }
      }
      return { ok: true };
    }),

  /** "Autos Finais": cálculo por comercial a partir dos ficheiros do mês. */
  calc: requireView("auto-iberdrola")
    .input(z.object({ month }))
    .handler(async ({ input, context }) => {
      const result = await buildCalc(input.month);
      const filterId = restrictToEmployee(context.role, context.employeeId);
      if (filterId !== null) {
        result.people = result.people.filter((p) => p.employeeId === filterId);
        result.totals = {
          gross: round2(result.people.reduce((s, p) => s + p.gross, 0)),
          chargeback: round2(result.people.reduce((s, p) => s + p.chargeback, 0)),
          due: round2(result.people.reduce((s, p) => s + p.due, 0)),
          missingTable: result.people.filter((p) => p.missingTable).length,
          medemTotal: round2(result.people.reduce((s, p) => s + p.medemTotal, 0)),
        };
      }
      return result;
    }),

  /** Define o desbloqueio de comissões de um comercial: 0 (objetivo) ou 25/50/75/100 (% do 2.º escalão). */
  forceCommissionsSet: requireEdit("auto-iberdrola")
    .input(z.object({ employeeId: z.number().int().positive(), pct: z.number().int().refine((v) => [0, 25, 50, 75, 100].includes(v), "Percentagem inválida.") }))
    .handler(async ({ input, context }) => {
      const filterId = restrictToEmployee(context.role, context.employeeId);
      assertOwnEmployee(filterId, input.employeeId);

      const [emp] = await db.select({ id: employees.id }).from(employees).where(and(iberdrolaStaff, eq(employees.id, input.employeeId)));
      if (!emp) return { found: false as const, forceCommissionsPct: 0 };
      await db.update(employees).set({ forceCommissionsPct: input.pct }).where(and(iberdrolaStaff, eq(employees.id, input.employeeId)));
      return { found: true as const, employeeId: input.employeeId, forceCommissionsPct: input.pct };
    }),

  /** Adiciona uma penalidade VNC a um comercial num mês. */
  vncAdd: requireEdit("auto-iberdrola")
    .input(z.object({ month, employeeId: z.number().int().positive(), idVenda: z.string().trim().min(1), amount: z.number().positive() }))
    .handler(async ({ input, context }) => {
      const filterId = restrictToEmployee(context.role, context.employeeId);
      assertOwnEmployee(filterId, input.employeeId);

      const [emp] = await db.select({ id: employees.id }).from(employees).where(and(iberdrolaStaff, eq(employees.id, input.employeeId)));
      if (!emp) return { found: false as const };
      const [row] = await db.insert(vncPenalties).values({ month: input.month, employeeId: input.employeeId, idVenda: input.idVenda, amount: input.amount }).returning();
      return { found: true as const, vnc: { id: row.id, idVenda: row.idVenda, amount: row.amount } };
    }),

  /** Remove uma penalidade VNC. */
  vncRemove: requireEdit("auto-iberdrola")
    .input(z.object({ id: z.number().int().positive() }))
    .handler(async ({ input }) => {
      await db.delete(vncPenalties).where(eq(vncPenalties.id, input.id));
      return { removed: true };
    }),

  /** Aplica um bloqueio de comissão ao auto de um comercial: total (tudo a 0 €) ou parcial (só o valor/percentagem indicado).
   *  Só admin/diretor. Nunca aparece no PDF/Excel do comercial.
   */
  blockAdd: requireRoles("admin", "diretor")
    .input(z.object({
      month,
      employeeId: z.number().int().positive(),
      kind: z.enum(["total", "parcial"]),
      mode: z.enum(["eur", "pct"]).optional(),
      value: z.number().min(0).optional(),
      note: z.string().trim().max(300).optional(),
    }))
    .handler(async ({ input, context }) => {
      const [emp] = await db.select({ id: employees.id, name: employees.name }).from(employees).where(and(iberdrolaStaff, eq(employees.id, input.employeeId)));
      if (!emp) return { found: false as const };

      const mode = input.kind === "total" ? "eur" : (input.mode ?? "eur");
      const value = input.kind === "total" ? 0 : (input.value ?? 0);
      if (input.kind === "parcial" && !(value > 0)) {
        throw new ORPCError("BAD_REQUEST", { message: "Indica um valor maior que 0 € ou uma percentagem maior que 0%." });
      }
      if (mode === "pct" && value > 100) {
        throw new ORPCError("BAD_REQUEST", { message: "A percentagem tem de ser no máximo 100%." });
      }

      // Um bloqueio total substitui qualquer parcial já existente no mesmo mês.
      if (input.kind === "total") {
        await db.delete(commissionBlocks).where(and(eq(commissionBlocks.month, input.month), eq(commissionBlocks.employeeId, input.employeeId)));
      }

      const [row] = await db.insert(commissionBlocks).values({
        month: input.month,
        employeeId: input.employeeId,
        kind: input.kind,
        mode,
        value,
        note: input.note ?? null,
        createdBy: context.employeeId,
      }).returning();

      return {
        found: true as const,
        block: { id: row.id, kind: row.kind, mode: row.mode, value: row.value, note: row.note, employeeName: emp.name },
      };
    }),

  /** Remove um bloqueio de comissão (só admin/diretor). */
  blockRemove: requireRoles("admin", "diretor")
    .input(z.object({ id: z.number().int().positive() }))
    .handler(async ({ input }) => {
      await db.delete(commissionBlocks).where(eq(commissionBlocks.id, input.id));
      return { removed: true };
    }),

  /** Anula o chargeback do auto de um comercial: total (retira todo o desconto das baixas) ou
   *  parcial (só o valor em € ou a percentagem do chargeback indicada). Nunca passa o chargeback
   *  existente, por isso nunca gera comissão extra. Só admin/diretor. Aparece no PDF e no Excel.
   */
  chargebackOverrideAdd: requireRoles("admin", "diretor")
    .input(z.object({
      month,
      employeeId: z.number().int().positive(),
      kind: z.enum(["total", "parcial"]),
      mode: z.enum(["eur", "pct"]).optional(),
      value: z.number().min(0).optional(),
      note: z.string().trim().max(300).optional(),
    }))
    .handler(async ({ input, context }) => {
      const [emp] = await db.select({ id: employees.id, name: employees.name }).from(employees).where(and(iberdrolaStaff, eq(employees.id, input.employeeId)));
      if (!emp) return { found: false as const };

      const mode = input.kind === "total" ? "eur" : (input.mode ?? "eur");
      const value = input.kind === "total" ? 0 : (input.value ?? 0);
      if (input.kind === "parcial" && !(value > 0)) {
        throw new ORPCError("BAD_REQUEST", { message: "Indica um valor maior que 0 € ou uma percentagem maior que 0%." });
      }
      if (mode === "pct" && value > 100) {
        throw new ORPCError("BAD_REQUEST", { message: "A percentagem tem de ser no máximo 100%." });
      }

      // Uma anulação total substitui qualquer parcial já existente no mesmo mês.
      if (input.kind === "total") {
        await db.delete(chargebackOverrides).where(and(eq(chargebackOverrides.month, input.month), eq(chargebackOverrides.employeeId, input.employeeId)));
      }

      const [row] = await db.insert(chargebackOverrides).values({
        month: input.month,
        employeeId: input.employeeId,
        kind: input.kind,
        mode,
        value,
        note: input.note ?? null,
        createdBy: context.employeeId,
      }).returning();

      return {
        found: true as const,
        override: { id: row.id, kind: row.kind, mode: row.mode, value: row.value, note: row.note, employeeName: emp.name },
      };
    }),

  /** Remove uma anulação de chargeback (só admin/diretor). */
  chargebackOverrideRemove: requireRoles("admin", "diretor")
    .input(z.object({ id: z.number().int().positive() }))
    .handler(async ({ input }) => {
      await db.delete(chargebackOverrides).where(eq(chargebackOverrides.id, input.id));
      return { removed: true };
    }),

  /** Desconta o saldo de adiantamento do colaborador no mês do auto.
   *  `total` desconta todo o saldo pendente; `parcial` desconta só o valor em € ou a
   *  percentagem do saldo indicada. Nunca passa o que o colaborador tem a receber (o
   *  devido nunca fica negativo) nem o saldo pendente de adiantamento. */
  advanceApply: requireRoles("admin", "diretor")
    .input(z.object({
      month,
      employeeId: z.number().int().positive(),
      mode: z.enum(["total", "parcial"]),
      unit: z.enum(["eur", "pct"]).optional(),
      value: z.number().min(0).optional(),
      note: z.string().trim().max(300).optional(),
    }))
    .handler(async ({ input, context }) => {
      const [emp] = await db.select({ id: employees.id, name: employees.name }).from(employees).where(and(iberdrolaStaff, eq(employees.id, input.employeeId)));
      if (!emp) return { ok: false as const, reason: "employee_not_found" as const };

      // Saldo pendente = adiantamentos − devoluções − descontos de todos os meses.
      const advList = await db.select().from(advances).where(eq(advances.employeeId, input.employeeId));
      const allDeds = await db.select().from(advanceDeductions).where(eq(advanceDeductions.employeeId, input.employeeId));
      const lent = round2(advList.reduce((s, a) => s + a.amount, 0));
      const repaid = round2(advList.reduce((s, a) => s + a.repaid, 0));
      const alreadyDeducted = round2(allDeds.reduce((s, d) => s + d.amount, 0));
      const pending = round2(Math.max(0, lent - repaid - alreadyDeducted));
      if (pending <= 0) return { ok: false as const, reason: "no_pending" as const };

      const unit = input.mode === "total" ? "eur" : (input.unit ?? "eur");
      const raw = input.mode === "total" ? pending : (input.value ?? 0);
      if (input.mode === "parcial" && !(raw > 0)) {
        throw new ORPCError("BAD_REQUEST", { message: "Indica um valor maior que 0 € ou uma percentagem maior que 0%." });
      }
      if (unit === "pct" && raw > 100) {
        throw new ORPCError("BAD_REQUEST", { message: "A percentagem tem de ser no máximo 100%." });
      }

      // Teto real do mês: só se pode descontar até ao que o colaborador tem a receber
      // nesse mês (mesma base do cálculo dos autos). Sem isto, um desconto sobre um mês
      // sem comissão ficava registado como "descontado" sem nunca ter sido retido.
      const calc = await buildCalc(input.month);
      const person = calc.people.find((p) => p.employeeId === input.employeeId);
      const dueThisMonth = round2(Math.max(0, person?.dueBeforeAdvance ?? 0));
      const cap = round2(Math.min(dueThisMonth, pending));
      if (cap <= 0) {
        return { ok: false as const, reason: "nothing_due" as const, dueThisMonth, pending };
      }

      const wanted = unit === "pct" ? round2(cap * (raw / 100)) : round2(raw);
      const amount = round2(Math.min(Math.max(0, wanted), cap));
      if (amount <= 0) return { ok: false as const, reason: "no_pending" as const };

      const [row] = await db.insert(advanceDeductions).values({
        month: input.month,
        employeeId: input.employeeId,
        advanceId: advList.length === 1 ? advList[0].id : null,
        amount,
        source: "auto",
        note: input.note ?? null,
        createdBy: context.employeeId,
      }).returning();

      return { ok: true as const, deduction: { id: row.id, amount: row.amount }, pendingBefore: pending, pendingAfter: round2(pending - amount), employeeName: emp.name };
    }),

  /** Remove um desconto de adiantamento do mês (só admin/diretor). */
  advanceRemove: requireRoles("admin", "diretor")
    .input(z.object({ id: z.number().int().positive() }))
    .handler(async ({ input }) => {
      await db.delete(advanceDeductions).where(eq(advanceDeductions.id, input.id));
      return { removed: true };
    }),

  /** Equipas com líder e membros ativos no mês (só as abertas por períodos de atividade). */
  teamList: requireView("auto-iberdrola")
    .input(z.object({ month }))
    .handler(async ({ input, context }) => {
      const monthStart = `${input.month}-01`;
      const monthEnd = `${input.month}-31`;
      const allTeams = await db.select().from(teams);
      const periods = await db.select().from(teamPeriods);
      const memberships = await db.select().from(teamMemberships)
        .where(sql`${teamMemberships.startDate} <= ${monthEnd} AND (${teamMemberships.endDate} IS NULL OR ${teamMemberships.endDate} >= ${monthStart})`);
      const staff = await db.select({ id: employees.id, name: employees.name }).from(employees).where(iberdrolaStaff);
      const names = new Map(staff.map((s) => [s.id, s.name]));
      const filterId = restrictToEmployee(context.role, context.employeeId);

      // Apenas equipas com um período de atividade a sobrepor o mês (abertas).
      let activeTeams = allTeams.filter((t) => {
        if (t.leaderId == null) return false;
        return periods.some((p) => p.teamId === t.id && p.startDate <= monthEnd && (p.endDate ?? monthEnd) >= monthStart);
      });

      // Não-admins: só equipas a que pertencem (líder ou membro).
      if (filterId !== null) {
        const myTeamIds = new Set<number>();
        for (const t of activeTeams) {
          if (t.leaderId === filterId) myTeamIds.add(t.id);
        }
        for (const m of memberships) {
          if (m.employeeId === filterId) myTeamIds.add(m.teamId);
        }
        activeTeams = activeTeams.filter((t) => myTeamIds.has(t.id));
      }

      return activeTeams
        .map((t) => {
          const leaderId = t.leaderId!;
          const memberSet = new Map<number, string>();
          for (const m of memberships) {
            if (m.teamId === t.id) memberSet.set(m.employeeId, names.get(m.employeeId) ?? `#${m.employeeId}`);
          }
          // O chefe também pertence à equipa, mesmo sem linha em team_memberships.
          memberSet.set(leaderId, names.get(leaderId) ?? `#${leaderId}`);
          const members = [...memberSet.entries()]
            .map(([employeeId, employeeName]) => ({ employeeId, employeeName }))
            .sort((a, b) => a.employeeName.localeCompare(b.employeeName));
          return {
            id: t.id,
            name: t.name,
            leaderId,
            leaderName: names.get(leaderId) ?? `#${leaderId}`,
            members,
          };
        })
        .filter((x) => x.members.length > 0);
    }),

  /** Lista todos os colaboradores, para escolher o destino de uma troca de venda. */
  staffList: requireView("auto-iberdrola")
    .input(z.object({ month: z.string().optional() }))
    .handler(async ({ context }) => {
      const rows = await db.select({ id: employees.id, name: employees.name }).from(employees).where(iberdrolaStaff);
      const filterId = restrictToEmployee(context.role, context.employeeId);
      let result = rows
        .map((r) => ({ employeeId: r.id, employeeName: r.name }));

      if (filterId !== null) {
        result = result.filter((r) => r.employeeId === filterId);
      }

      return result.sort((a, b) => a.employeeName.localeCompare(b.employeeName));
    }),

  /** Lista as trocas de venda (overrides) do mês. */
  overrideList: requireView("auto-iberdrola")
    .input(z.object({ month }))
    .handler(async ({ input, context }) => {
      const rows = await db.select().from(iberdrolaOverrides).where(eq(iberdrolaOverrides.month, input.month));
      const staff = await db.select({ id: employees.id, name: employees.name }).from(employees).where(iberdrolaStaff);
      const names = new Map(staff.map((s) => [s.id, s.name]));
      const filterId = restrictToEmployee(context.role, context.employeeId);
      let result = rows.map((r) => ({
        id: r.id,
        idVenda: r.idVenda,
        fromEmployeeId: r.fromEmployeeId,
        fromName: names.get(r.fromEmployeeId) ?? `#${r.fromEmployeeId}`,
        toEmployeeId: r.toEmployeeId,
        toName: names.get(r.toEmployeeId) ?? `#${r.toEmployeeId}`,
        pricingTable: r.pricingTable,
      }));
      if (filterId !== null) {
        result = result.filter((r) => r.fromEmployeeId === filterId || r.toEmployeeId === filterId);
      }
      return result;
    }),

  /** Precos de cada venda pela tabela do comercial de origem e pela tabela do destino.
   *  Devolve, por venda, quanto ela paga com cada uma das tabelas, para o utilizador
   *  escolher no momento da troca. A venda passa sempre para o auto do destino. */
  swapQuote: requireView("auto-iberdrola")
    .input(z.object({ month, fromEmployeeId: z.number().int().positive(), toEmployeeId: z.number().int().positive().optional() }))
    .handler(async ({ input }) => {
      const calc = await buildCalc(input.month, { skipPrevChargeback: true });
      const from = calc.people.find((x) => x.employeeId === input.fromEmployeeId) ?? null;

      // Escalao da tabela de cada comercial (o destino pode nao ter vendas no mes).
      const fromUnit = await sellerUnitFor(input.month, input.fromEmployeeId, 0);
      const toUnit = input.toEmployeeId != null
        ? await sellerUnitFor(input.month, input.toEmployeeId, 0)
        : { missingTable: true, unit: null };

      const priceWith = (u: { luz: number; gas: number; dd: number; fe: number; pel: number } | null, meta: { energy: "luz" | "gas"; hasDD: boolean; hasFE: boolean; hasPEL: boolean }): number | null => {
        if (!u) return null;
        const base = meta.energy === "gas" ? u.gas : u.luz;
        const svc = (meta.hasDD ? u.dd : 0) + (meta.hasFE ? u.fe : 0) + (meta.hasPEL ? u.pel : 0);
        return round2(base + svc);
      };

      const metas = (from as { saleMeta?: { idVenda: string; energy: "luz" | "gas"; hasDD: boolean; hasFE: boolean; hasPEL: boolean }[] } | null)?.saleMeta ?? [];
      const bySale = new Map<string, typeof metas>();
      for (const m of metas) {
        const arr = bySale.get(m.idVenda) ?? [];
        arr.push(m);
        bySale.set(m.idVenda, arr);
      }

      const sumWith = (u: { luz: number; gas: number; dd: number; fe: number; pel: number } | null, parts: typeof metas) => {
        const vals = parts.map((m) => priceWith(u, m));
        if (vals.some((v) => v == null)) return null;
        return round2(vals.reduce((t, v) => t + (v ?? 0), 0));
      };

      return {
        fromMissingTable: fromUnit.missingTable,
        toMissingTable: toUnit.missingTable,
        sales: [...bySale.keys()].map((idVenda) => {
          const parts = bySale.get(idVenda) ?? [];
          return { idVenda, byFrom: sumWith(fromUnit.unit, parts), byTo: sumWith(toUnit.unit, parts) };
        }),
      };
    }),

  /** Troca uma venda de um comercial para outro no mês. */
  overrideCreate: requireEdit("auto-iberdrola")
    .input(z.object({
      month,
      idVenda: z.string().trim().min(1),
      fromEmployeeId: z.number().int().positive(),
      toEmployeeId: z.number().int().positive(),
      pricingTable: z.enum(["atual", "destino"]).optional(),
    }))
    .handler(async ({ input }) => {
      if (input.fromEmployeeId === input.toEmployeeId) return { error: "Origem e destino são iguais." as const };
      const [row] = await db.insert(iberdrolaOverrides).values({ ...input, pricingTable: input.pricingTable ?? "destino" }).returning();
      return { created: row };
    }),

  /** Remove uma troca de venda (desfaz). */
  overrideRemove: requireEdit("auto-iberdrola")
    .input(z.object({ id: z.number().int().positive() }))
    .handler(async ({ input }) => {
      await db.delete(iberdrolaOverrides).where(eq(iberdrolaOverrides.id, input.id));
      return { removed: true };
    }),

  /** Lista os PDFs guardados na aba Autos (filtros + paginação de 20). */
  pdfList: requireView("auto-iberdrola")
    .input(
      z.object({
        employeeId: z.number().int().positive().optional(),
        leaderId: z.number().int().positive().optional(),
        from: month.optional(),
        to: month.optional(),
        page: z.number().int().positive().default(1),
        pageSize: z.number().int().positive().max(100).default(20),
      }),
    )
    .handler(async ({ input, context }) => {
      const conds = [];
      const monthCube = sql`substr(${autoPdfs.month}, 1, 7)`;

      // Visibilidade: admin/diretor veem tudo; chefe vê a sua equipa; vendedor só o seu.
      const filterId = restrictToEmployee(context.role, context.employeeId);
      if (filterId !== null) {
        const led = await db.select({ id: teams.id }).from(teams).where(eq(teams.leaderId, filterId));
        if (led.length) {
          conds.push(or(eq(autoPdfs.leaderId, filterId), inArray(autoPdfs.teamId, led.map((t) => t.id)))!);
        } else {
          conds.push(eq(autoPdfs.employeeId, filterId));
        }
      }

      // Selecionar um chefe mostra todos os comerciais da equipa dele.
      if (input.leaderId != null) {
        const led = await db.select({ id: teams.id }).from(teams).where(eq(teams.leaderId, input.leaderId));
        conds.push(or(eq(autoPdfs.leaderId, input.leaderId), led.length ? inArray(autoPdfs.teamId, led.map((t) => t.id)) : undefined)!);
      }
      if (input.employeeId != null) conds.push(eq(autoPdfs.employeeId, input.employeeId));
      if (input.from) conds.push(gte(monthCube, input.from));
      if (input.to) conds.push(lte(monthCube, input.to));

      const where = conds.length ? and(...conds) : undefined;

      const [tot] = await db.select({ n: sql<number>`count(*)`.as("n") }).from(autoPdfs).where(where);
      const total = Number(tot?.n ?? 0);

      const rows = await db
        .select()
        .from(autoPdfs)
        .where(where)
        .orderBy(desc(autoPdfs.month), asc(autoPdfs.employeeName))
        .limit(input.pageSize)
        .offset((input.page - 1) * input.pageSize);

      return {
        total,
        page: input.page,
        pageSize: input.pageSize,
        pageCount: Math.max(1, Math.ceil(total / input.pageSize)),
        items: rows.map((r) => ({
          id: r.id,
          month: r.month,
          employeeId: r.employeeId,
          employeeName: r.employeeName,
          teamId: r.teamId,
          leaderId: r.leaderId,
          label: r.label,
          size: r.size,
          uploadedBy: r.uploadedBy,
          createdAt: r.createdAt,
        })),
      };
    }),

  /** Comerciais que já têm PDFs guardados (para o filtro por vendedor). */
  pdfSellers: requireView("auto-iberdrola").handler(async ({ context }) => {
    const filterId = restrictToEmployee(context.role, context.employeeId);
    let rows: { employeeId: number; employeeName: string }[];
    if (filterId !== null) {
      const led = await db.select({ id: teams.id }).from(teams).where(eq(teams.leaderId, filterId));
      const conds = led.length
        ? or(eq(autoPdfs.leaderId, filterId), inArray(autoPdfs.teamId, led.map((t) => t.id)))
        : eq(autoPdfs.employeeId, filterId);
      rows = await db
        .selectDistinct({ employeeId: autoPdfs.employeeId, employeeName: autoPdfs.employeeName })
        .from(autoPdfs)
        .where(conds);
    } else {
      rows = await db.selectDistinct({ employeeId: autoPdfs.employeeId, employeeName: autoPdfs.employeeName }).from(autoPdfs);
    }
    return rows.sort((a, b) => a.employeeName.localeCompare(b.employeeName));
  }),

  /** Chefes de equipa a quem pertencem PDFs guardados (para o filtro por chefe). */
  pdfTeams: requireView("auto-iberdrola").handler(async ({ context }) => {
    const filterId = restrictToEmployee(context.role, context.employeeId);
    const conds = filterId === null ? [] : [eq(autoPdfs.leaderId, filterId)];
    const rows = await db
      .selectDistinct({ leaderId: autoPdfs.leaderId, leaderName: autoPdfs.employeeName })
      .from(autoPdfs)
      .where(conds.length ? and(...conds) : undefined);
    const out = rows.filter((r): r is { leaderId: number; leaderName: string } => r.leaderId != null);
    // Nome do chefe vem dos funcionários, não do PDF, para não depender do vendedor registado.
    const ids = out.map((r) => r.leaderId);
    const staff = ids.length ? await db.select({ id: employees.id, name: employees.name }).from(employees).where(and(iberdrolaStaff, inArray(employees.id, ids))) : [];
    const names = new Map(staff.map((s) => [s.id, s.name]));
    return out
      .map((r) => ({ leaderId: r.leaderId, leaderName: names.get(r.leaderId) ?? r.leaderName }))
      .sort((a, b) => a.leaderName.localeCompare(b.leaderName));
  }),

  /** Elimina um PDF guardado. Só admin/diretor. */
  pdfRemove: requireRoles("admin", "diretor")
    .input(z.object({ id: z.number().int().positive() }))
    .handler(async ({ input }) => {
      const [row] = await db.select({ path: autoPdfs.path }).from(autoPdfs).where(eq(autoPdfs.id, input.id));
      if (!row) return { removed: false as const };
      await db.delete(autoPdfs).where(eq(autoPdfs.id, input.id));
      try {
        unlinkSync(join(AUTO_PDF_DIR, row.path));
      } catch {
        /* o ficheiro já não existe em disco */
      }
      return { removed: true as const };
    }),

  /** Resumo dos autos de um funcionário, por mês (para a ficha do funcionário). */
  employee: requireView("auto-iberdrola")
    .input(z.object({ employeeId: z.number() }))
    .handler(async ({ input, context }) => {
      const filterId = restrictToEmployee(context.role, context.employeeId);
      assertOwnEmployee(filterId, input.employeeId);

      const months = await db.select({ month: iberdrolaImports.month }).from(iberdrolaImports).groupBy(iberdrolaImports.month).orderBy(asc(iberdrolaImports.month));
      const out: { month: string; person: IberdrolaPerson | null }[] = [];
      for (const { month } of months) {
        const calc = await buildCalc(month);
        const person = calc.people.find((p) => p.employeeId === input.employeeId) ?? null;
        if (person) out.push({ month, person });
      }
      return out;
    }),
};

/* ------------------------------------------------------------
 * Upload e download do ficheiro original (Hono, multipart).
 * O ficheiro é guardado em disco em public/uploads/iberdrola/ e
 * servido em /api/iberdrola/file/:id para descarregar.
 * ------------------------------------------------------------ */

interface Ctx {
  userId: string;
  name: string;
  role: Role;
  employeeId: number | null;
  permissions: Permissions;
}

async function resolveCtx(headers: Headers): Promise<Ctx | null> {
  const session = await auth.api.getSession({ headers });
  if (!session) return null;
  const [r] = await db.select().from(userRoles).where(eq(userRoles.userId, session.user.id));
  const role: Role = (r?.role ?? "vendedor") as Role;
  return {
    userId: session.user.id,
    name: session.user.name || session.user.email,
    role,
    employeeId: r?.employeeId ?? null,
    permissions: effectivePermissions(role, r?.permissions ?? null),
  };
}

/**
 * Guarda uma cópia do PDF no arquivo da aba Autos.
 *
 * Um registo por mês + comercial: se já existir um PDF para esse mês e comercial
 * não se duplica nada, e devolve-se `duplicate: true` para a interface avisar.
 * A equipa e o chefe ficam registados no momento da gravação, para que o filtro
 * por chefe continue a funcionar mesmo que o comercial mude de equipa depois.
 */
async function saveAutoPdf({
  ctx,
  month: m,
  person,
  pdf,
}: {
  ctx: Ctx;
  month: string;
  person: IberdrolaPerson;
  pdf: Buffer;
}): Promise<{ label: string; duplicate: boolean }> {
  const label = autoLabel(m, person.employeeName);

  const [existing] = await db
    .select({ id: autoPdfs.id, uploadedBy: autoPdfs.uploadedBy })
    .from(autoPdfs)
    .where(and(eq(autoPdfs.month, m), eq(autoPdfs.employeeId, person.employeeId)));
  if (existing) return { label, duplicate: true };

  // Equipa e chefe do comercial no mês do auto.
  const monthStart = `${m}-01`;
  const monthEnd = `${m}-31`;
  const memberships = await db
    .select({ teamId: teamMemberships.teamId })
    .from(teamMemberships)
    .where(
      and(
        eq(teamMemberships.employeeId, person.employeeId),
        lte(teamMemberships.startDate, monthEnd),
        or(sql`${teamMemberships.endDate} IS NULL`, gte(teamMemberships.endDate, monthStart)),
      ),
    );
  const teamIds = memberships.map((x) => x.teamId);
  const teamRows = teamIds.length ? await db.select().from(teams).where(inArray(teams.id, teamIds)) : [];
  const withLeader = teamRows.find((t) => t.leaderId != null) ?? null;

  const stored = `${person.employeeId}-${m}.pdf`;
  mkdirSync(AUTO_PDF_DIR, { recursive: true });
  writeFileSync(join(AUTO_PDF_DIR, stored), pdf);

  await db
    .insert(autoPdfs)
    .values({
      month: m,
      employeeId: person.employeeId,
      employeeName: person.employeeName,
      teamId: withLeader?.id ?? null,
      leaderId: withLeader?.leaderId ?? null,
      label,
      path: stored,
      size: pdf.length,
      uploadedBy: ctx.name,
    })
    .onConflictDoNothing();

  return { label, duplicate: false };
}

/** Normaliza texto para localizar as colunas "ID de venda" e "Estado". */
const norm = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();
const cell = (v: unknown): string => (v == null ? "" : typeof v === "number" ? String(v) : String(v).trim());

/** Lê uma folha do workbook e devolve as linhas normalizadas. */
function parseSheet(
  wb: { Sheets: Record<string, unknown> },
  XLSX: { utils: { sheet_to_json: (ws: unknown, opts: Record<string, unknown>) => unknown[][] } },
  sheetName: string,
  sheet: "auto" | "chargeback" | "medem",
) {
  const ws = wb.Sheets[sheetName];
  if (!ws) return [];
  const filled = (r: unknown[]) => r.filter((x) => x != null && String(x).trim() !== "").length;
  const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null, blankrows: true });
  const hi = aoa.findIndex((r) => filled(r) >= 2);
  if (hi < 0) return [];
  const headers = aoa[hi] as unknown[];
  const idIdx = headers.findIndex((h) => norm(cell(h)) === "id de venda");
  const estIdx = headers.findIndex((h) => norm(cell(h)) === "estado");
  const out: { sheet: "auto" | "chargeback" | "medem"; rowIndex: number; idVenda: string | null; estado: string | null; data: Record<string, string | null> }[] = [];
  aoa.slice(hi + 1).forEach((r, i) => {
    if (!filled(r)) return;
    const data: Record<string, string | null> = {};
    headers.forEach((h, j) => {
      data[cell(h)] = r[j] == null ? null : cell(r[j]);
    });
    const idV = idIdx >= 0 ? cell(r[idIdx]) : "";
    const est = estIdx >= 0 ? cell(r[estIdx]) : "";
    out.push({ sheet, rowIndex: i + hi + 2, idVenda: idV || null, estado: est || null, data });
  });
  return out;
}

export function iberdrolaRoutes(app: Hono) {
  // Carregar um ficheiro Iberdrola (multipart: file + month).
  app.post("/api/iberdrola/upload", async (c) => {
    const ctx = await resolveCtx(c.req.raw.headers);
    if (!ctx) return c.json({ error: "Sem sessão" }, 401);
    if (!ctx.permissions["auto-iberdrola"]?.edit) return c.json({ error: "Sem permissão para carregar ficheiros" }, 403);

    const form = await c.req.formData().catch(() => null);
    if (!form) return c.json({ error: "Corpo inválido" }, 400);
    const file = form.get("file") as File | null;
    if (!file) return c.json({ error: "Ficheiro em falta" }, 400);
    const m = (form.get("month") as string) || "";
    if (!/^\d{4}-\d{2}$/.test(m)) return c.json({ error: "Escolhe o mês a que este auto pertence." }, 400);

    const buf = Buffer.from(await file.arrayBuffer());
    if (!buf.length) return c.json({ error: "Ficheiro vazio" }, 422);

    let wb: { SheetNames: string[]; Sheets: Record<string, unknown> };
    let XLSX: { utils: { sheet_to_json: (ws: unknown, opts: Record<string, unknown>) => unknown[][] } };
    try {
      XLSX = (await import("xlsx")) as unknown as typeof XLSX;
      wb = XLSX.read(buf, { type: "buffer", cellDates: false }) as unknown as typeof wb;
    } catch {
      return c.json({ error: "Não foi possível ler o ficheiro. Confirma que é um Excel (.xlsx/.xls)." }, 422);
    }

    const sheetName = (want: string) => wb.SheetNames.find((n) => norm(n).includes(want));

    const rows: { sheet: "auto" | "chargeback" | "medem"; rowIndex: number; idVenda: string | null; estado: string | null; data: Record<string, string | null> }[] = [];
    for (const want of ["auto", "chargeback", "medem"] as const) {
      const sn = sheetName(want);
      if (sn) rows.push(...parseSheet(wb, XLSX, sn, want));
    }
    if (!rows.length) return c.json({ error: "Não foram encontradas as folhas 'auto'/'chargeback'/'medem' neste ficheiro. neste ficheiro." }, 422);

    // Guarda o ficheiro original em disco para poder ser descarregado mais tarde.
    if (!existsSync(UPLOAD_DIR)) mkdirSync(UPLOAD_DIR, { recursive: true });
    const safeName = file.name.replace(/[^\w.\-]+/g, "_").slice(-80) || "auto.xlsx";
    const storedName = `${Date.now()}-${crypto.randomUUID()}-${safeName}`;
    writeFileSync(join(UPLOAD_DIR, storedName), buf);

    const [imp] = await db
      .insert(iberdrolaImports)
      .values({ filename: file.name || safeName, month: m, path: storedName, uploadedBy: ctx.name })
      .returning({ id: iberdrolaImports.id });

    await db.insert(iberdrolaRows).values(
      rows.map((r) => ({ importId: imp.id, sheet: r.sheet, rowIndex: r.rowIndex, idVenda: r.idVenda, estado: r.estado, data: r.data })),
    );

    return c.json({ id: imp.id, rows: rows.length }, 201);
  });

  // Descarregar o ficheiro original.
  app.get("/api/iberdrola/file/:id", async (c) => {
    const ctx = await resolveCtx(c.req.raw.headers);
    if (!ctx) return c.json({ error: "Sem sessão" }, 401);
    if (!ctx.permissions["auto-iberdrola"]?.view) return c.json({ error: "Sem permissão" }, 403);

    const id = Number(decodeURIComponent(c.req.param("id")));
    if (!Number.isInteger(id) || id <= 0) return c.notFound();
    const [imp] = await db.select().from(iberdrolaImports).where(eq(iberdrolaImports.id, id));
    if (!imp || !imp.path) return c.json({ error: "O ficheiro original não foi guardado para este registo." }, 404);

    let buf: Buffer;
    try {
      buf = readFileSync(join(UPLOAD_DIR, imp.path));
    } catch {
      return c.json({ error: "O ficheiro já não existe no servidor." }, 404);
    }
    const ext = (imp.filename.split(".").pop() || "xlsx").toLowerCase();
    const type = ext === "csv" ? "text/csv" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    return new Response(buf as unknown as BodyInit, {
      headers: {
        "Content-Type": type,
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(imp.filename)}`,
      },
    });
  });

  // Exportar Excel geral dos autos do mês (uma folha por comercial).
  app.get("/api/iberdrola/export-excel/:month", async (c) => {
    const ctx = await resolveCtx(c.req.raw.headers);
    if (!ctx) return c.json({ error: "Sem sessão" }, 401);
    if (!ctx.permissions["auto-iberdrola"]?.view) return c.json({ error: "Sem permissão" }, 403);

    const m = decodeURIComponent(c.req.param("month"));
    if (!/^\d{4}-\d{2}$/.test(m)) return c.json({ error: "Mês inválido" }, 400);

    const calc = await buildCalc(m);
    const filterId = restrictToEmployee(ctx.role, ctx.employeeId);
    let people = calc.people;
    if (filterId !== null) people = people.filter((p) => p.employeeId === filterId);
    if (!people.length) return c.json({ error: "Sem autos neste mês" }, 404);

    const XLSX = (await import("xlsx")) as unknown as {
      utils: { aoa_to_sheet: (data: unknown[][]) => unknown; book_new: () => unknown; book_append_sheet: (wb: unknown, ws: unknown, name: string) => void };
      write: (wb: unknown, opts: unknown) => Buffer;
    };

    const wb = XLSX.utils.book_new();
    const maxSheetLen = 31;

    for (const p of people) {
      const rows: unknown[][] = [];

      rows.push([p.employeeName]);
      rows.push([`Tabela: ${p.tableName ?? "Sem tabela"}`, "", `Mês: ${m}`]);
      rows.push(["Escalão", String(p.bandSales), "", "Gross", `${p.gross.toFixed(2)} €`, "", "Devido", `${p.due.toFixed(2)} €`]);
      rows.push(["Vendas", String(p.salesCount), "", "Chargeback", `${p.chargeback.toFixed(2)} €`]);
      if (p.chargebackForgiven > 0) rows.push(["", "", "", "Chargeback anulado", `-${p.chargebackForgiven.toFixed(2)} €`]);
      if (p.advanceCut > 0) rows.push(["", "", "", "Adiantamento descontado", `-${p.advanceCut.toFixed(2)} €`]);
      rows.push([]);

      rows.push(["--- ESCALÃO ATINGIDO ---"]);
      rows.push(["Item", "Valor unitário", "Qtd", "Total"]);
      if (p.unit) {
        rows.push(["Luz", `${p.unit.luz.toFixed(2)} €`, p.luzCount, `${(p.unit.luz * p.luzCount).toFixed(2)} €`]);
        rows.push(["Gás", `${p.unit.gas.toFixed(2)} €`, p.gasCount, `${(p.unit.gas * p.gasCount).toFixed(2)} €`]);
        if (p.ddCount > 0) rows.push(["Débito Direto", `${p.unit.dd.toFixed(2)} €`, p.ddCount, `${(p.unit.dd * p.ddCount).toFixed(2)} €`]);
        if (p.feCount > 0) rows.push(["Fatura Eletrónica", `${p.unit.fe.toFixed(2)} €`, p.feCount, `${(p.unit.fe * p.feCount).toFixed(2)} €`]);
        if (p.pelCount > 0) rows.push(["PEL", `${p.unit.pel.toFixed(2)} €`, p.pelCount, `${(p.unit.pel * p.pelCount).toFixed(2)} €`]);
      } else {
        rows.push(["(sem escalão)"]);
      }
      rows.push([]);

      if (p.ruleEffects.length > 0) {
        rows.push(["--- REGRAS APLICADAS ---"]);
        rows.push(["Regra", "Tipo", "Valor"]);
        for (const r of p.ruleEffects) {
          const tipo = r.type === "auto" ? "Automática" : r.type === "unlock" ? "Desbloqueio" : r.type === "vnc" ? "VNC" : "Manual";
          rows.push([r.name, tipo, `${r.amount.toFixed(2)} €`]);
        }
        rows.push([]);
      }

      if (p.vncs.length > 0) {
        rows.push(["--- PENALIDADES VNC ---"]);
        rows.push(["ID Venda", "Valor"]);
        for (const v of p.vncs) rows.push([v.idVenda, `${v.amount.toFixed(2)} €`]);
        rows.push([]);
      }

      if (p.overridesOut.length > 0 || p.overridesIn.length > 0) {
        rows.push(["--- TROCAS DE VENDA ---"]);
        rows.push(["ID Venda", "Direção", "Comercial"]);
        for (const o of p.overridesOut) rows.push([o.idVenda, "Cedida →", o.toName]);
        for (const o of p.overridesIn) rows.push([o.idVenda, "← Recebida", o.fromName]);
        rows.push([]);
      }

      rows.push(["--- VENDAS ---"]);
      rows.push(["ID venda", "Serviço", "Base (€)", "Déb. Direto", "Fat. Eletrónica", "PEL", "Total"]);
      for (const l of p.lines) {
        rows.push([l.idVenda, l.service, l.base.toFixed(2), (l.dd || ""), (l.fe || ""), (l.pel || ""), l.total.toFixed(2)]);
      }
      const baseSum = p.lines.reduce((s, l) => s + l.base, 0);
      const ddSum = p.lines.reduce((s, l) => s + l.dd, 0);
      const feSum = p.lines.reduce((s, l) => s + l.fe, 0);
      const pelSum = p.lines.reduce((s, l) => s + l.pel, 0);
      const totalSum = p.lines.reduce((s, l) => s + l.total, 0);
      rows.push(["TOTAL", `${p.lines.length} linhas`, baseSum.toFixed(2), ddSum.toFixed(2), feSum.toFixed(2), pelSum.toFixed(2), totalSum.toFixed(2)]);
      rows.push([]);

      if (p.chargebackLines.length > 0) {
        rows.push(["--- CHARGEBACK ---"]);
        rows.push(["ID venda", "Serviço", "Base (€)", "Déb. Direto", "Fat. Eletrónica", "PEL", "Total"]);
        for (const l of p.chargebackLines) {
          rows.push([l.idVenda, l.service, l.base.toFixed(2), (l.dd || ""), (l.fe || ""), (l.pel || ""), l.total.toFixed(2)]);
        }
        const cbSum = p.chargebackLines.reduce((s, l) => s + l.total, 0);
        rows.push(["TOTAL", `${p.chargebackLines.length} linhas`, "", "", "", "", cbSum.toFixed(2)]);
        if (p.chargebackForgiven > 0) {
          for (const co of p.chargebackOverrides) {
            const desc = co.kind === "total" ? "Anulacao total" : co.mode === "pct" ? `Anulacao parcial (${co.value}%)` : "Anulacao parcial";
            rows.push([desc + (co.note ? ` - ${co.note}` : ""), "", "", "", "", "", (-co.forgiven).toFixed(2)]);
          }
          rows.push(["Chargeback a descontar (apos anulacoes)", "", "", "", "", "", p.chargebackNet.toFixed(2)]);
        }
      }

      if (p.advanceCut > 0) {
        rows.push([]);
        rows.push(["--- ADIANTAMENTO ---"]);
        rows.push(["Descricao", "", "", "Valor"]);
        for (const ad of p.advanceDeductions) {
          const desc = ad.source === "auto" ? "Desconto de adiantamento" : "Desconto de adiantamento (manual)";
          rows.push([desc + (ad.note ? ` - ${ad.note}` : ""), "", "", (-ad.amount).toFixed(2)]);
        }
        rows.push(["TOTAL", "", "", (-p.advanceCut).toFixed(2)]);
        rows.push(["Saldo por descontar", "", "", p.advancePending.toFixed(2)]);
      }

      if (p.medemLines && p.medemLines.length > 0) {
        rows.push([]);
        rows.push(["--- MEDEM ---"]);
        rows.push(["ID venda", "Pontos", "Comissão (€/ponto)", "Total"]);
        for (const l of p.medemLines) {
          rows.push([l.idVenda, l.pontos, l.commission.toFixed(2), l.total.toFixed(2)]);
        }
        rows.push(["TOTAL", `${p.medemLines.length} linhas`, "", p.medemTotal.toFixed(2)]);
      }

      const ws = XLSX.utils.aoa_to_sheet(rows);
      const sheetName = p.employeeName.slice(0, maxSheetLen).replace(/[\\/*?:[\]]/g, "_");
      XLSX.utils.book_append_sheet(wb, ws, sheetName);
    }

    const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
    return new Response(buf as unknown as BodyInit, {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(`Auto_Iberdrola_${m}.xlsx`)}`,
      },
    });
  });

  // PDF detalhado por comercial (design bonito, via HTML → Chrome headless).
  app.get("/api/iberdrola/pdf/:month/:employeeId", async (c) => {
    const ctx = await resolveCtx(c.req.raw.headers);
    if (!ctx) return c.json({ error: "Sem sessão" }, 401);
    if (!ctx.permissions["auto-iberdrola"]?.view) return c.json({ error: "Sem permissão" }, 403);

    const m = decodeURIComponent(c.req.param("month"));
    if (!/^\d{4}-\d{2}$/.test(m)) return c.json({ error: "Mês inválido" }, 400);
    const empId = Number(decodeURIComponent(c.req.param("employeeId")));
    if (!Number.isInteger(empId) || empId <= 0) return c.json({ error: "Funcionário inválido" }, 400);

    // Não-admins só podem ver o seu próprio PDF.
    const filterId = restrictToEmployee(ctx.role, ctx.employeeId);
    if (filterId !== null && filterId !== empId) return c.json({ error: "Sem permissão" }, 403);

    const calc = await buildCalc(m);
    const p = calc.people.find((x) => x.employeeId === empId);
    if (!p) return c.json({ error: "Comercial sem autos neste mês" }, 404);

    let pdfBuf: Buffer;
    try {
      pdfBuf = buildIberdrolaPdf(p, m);
    } catch {
      return c.json({ error: "Erro ao gerar o PDF." }, 500);
    }

    // Guarda uma cópia na aba Autos (um registo por mês + comercial).
    let saved: { label: string; duplicate: boolean } | null = null;
    try {
      saved = await saveAutoPdf({ ctx, month: m, person: p, pdf: pdfBuf });
    } catch {
      saved = null; // falha ao arquivar não deve impedir o descarregamento
    }

    const safeName = p.employeeName.replace(/[^a-zA-Z0-9À-ÿ\-_ ]/g, "").replace(/\s+/g, "_").slice(0, 40) || "comercial";
    return new Response(pdfBuf as unknown as BodyInit, {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(`Auto_Iberdrola_${safeName}_${m}.pdf`)}`,
        "X-Auto-Label": encodeURIComponent(saved?.label ?? autoLabel(m, p.employeeName)),
        "X-Auto-Duplicate": saved?.duplicate ? "1" : "0",
      },
    });
  });

  // Descarregar um PDF guardado na aba Autos (nome do ficheiro = etiqueta).
  app.get("/api/iberdrola/autos/file/:id", async (c) => {
    const ctx = await resolveCtx(c.req.raw.headers);
    if (!ctx) return c.json({ error: "Sem sessão" }, 401);
    if (!ctx.permissions["auto-iberdrola"]?.view) return c.json({ error: "Sem permissão" }, 403);

    const id = Number(decodeURIComponent(c.req.param("id")));
    if (!Number.isInteger(id) || id <= 0) return c.notFound();
    // ?inline=1 abre o PDF no browser (Visualizar); por omissão descarrega.
    const inline = c.req.query("inline") === "1";
    const [row] = await db.select().from(autoPdfs).where(eq(autoPdfs.id, id));
    if (!row) return c.json({ error: "PDF não encontrado." }, 404);

    // Visibilidade: admin/diretor veem tudo; chefe a sua equipa; vendedor só o seu.
    const filterId = restrictToEmployee(ctx.role, ctx.employeeId);
    if (filterId !== null) {
      const led = await db.select({ id: teams.id }).from(teams).where(eq(teams.leaderId, filterId));
      const mine = led.some((t) => t.id === row.teamId);
      if (row.employeeId !== filterId && row.leaderId !== filterId && !mine) {
        return c.json({ error: "Sem permissão" }, 403);
      }
    }

    let buf: Buffer;
    try {
      buf = readFileSync(join(AUTO_PDF_DIR, row.path));
    } catch {
      return c.json({ error: "O ficheiro já não existe no servidor." }, 404);
    }
    return new Response(buf as unknown as BodyInit, {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(`${row.label}.pdf`)}`,
      },
    });
  });
}

export { buildCalc };
