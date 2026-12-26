import { iberdrolaStaff, isOperatorDirector, operatorEmployeeId } from "../shared/operator-staff";
import { GOLD_LUZ_NOT_CONVERTED, GOLD_SALE_COUNTED, SALE_COUNTED, getServiceLabels } from "../shared/client-forms";
import { z } from "zod";
import { crmServiceScope } from "../shared/crm-service-scope";
import { and, eq, gte, inArray, lte, notInArray, sql } from "drizzle-orm";
import { authed, requireView } from "../middleware/auth";
import { db } from "../database";
import { absences, advances, candidates, clients, departments, employees, jobOpenings, payments, goldCrmTables, sales, saleStatusHistory, salesTargets, teamMemberships, teamPeriods, teams } from "../database/schema";
import { fleetCards, fuelEntries, vehicleMaintenance, vehicles } from "../database/fleet-schema";
import { localWithPhotos } from "../lib/s3";
import { activeInMonth } from "../shared/hierarchy";
import { monthWorkdays } from "../shared/workdays";
import { matchesPlace } from "../shared/concelhos";
import { SUPPLIER_EXCLUDED_STATUS, normalizeSupplier } from "../shared/suppliers";

import { goldModule } from "../../shared/navigation";

function createReports(tables: Pick<typeof goldCrmTables, "clients" | "sales" | "salesTargets" | "saleStatusHistory">, gold: boolean) {
  const { clients, sales, salesTargets, saleStatusHistory } = tables;
  const reportView = (path: string) => gold ? requireView(goldModule(path)) : authed;
  const FORECAST_COUNTED = ["Em Fornecimento", "Control", "Em Processo", "Prospeção", "Pedido", "Pendente", "Lead", "Não Contactado", "Agendado", "Orçamento Enviado", "Negociação", "Fechado", "Contrato Enviado", "Em Instalação", "Ativado"];
  const FORECAST_EXCLUDED = ["Baixa", "Pedido de Baixa", "Anulado"];
  const COUNTED = gold ? GOLD_SALE_COUNTED : SALE_COUNTED;

  /**
   * Previsao de fecho do mes: quantas vendas se estima que fiquem "Em Fornecimento"
   * ate ao fim do mes. Soma tres parcelas:
   *  1. as que ja estao em fornecimento (contam pelo dia em que entraram nesse estado);
   *  2. as pendentes que, ao ritmo normal de fecho da equipa/vendedor, ainda entram
   *     este mes (mede-se o tempo tipico entre a assinatura e a entrada em fornecimento);
   *  3. as que ainda se assinam ao ritmo de dias uteis decorridos.
   * Num mes ja fechado nao se projeta nada: reporta-se apenas o fecho real.
   * A meta do mes (quando existe) da o progresso.
   */
  /** Ciclo de fecho: quantos dias passam, em regra, entre a assinatura e a entrada em fornecimento. */
  type Ciclo = { mediana: number; p75: number; p90: number; amostra: number };

  /** Mede o ciclo sobre as vendas que ja entraram em fornecimento. */
  async function cicloFecho(scope: SellerScope, services: string[]): Promise<Ciclo> {
    const hist = await db
      .select({ data: sales.date, details: sales.details, entrou: sql<string>`min(${saleStatusHistory.changedOn})` })
      .from(sales)
      .innerJoin(saleStatusHistory, and(eq(saleStatusHistory.saleId, sales.id), eq(saleStatusHistory.energy, "luz"), inArray(saleStatusHistory.status, COUNTED)))
      .where(and(sellerWhere(scope), inArray(sales.service, services), inArray(sales.status, COUNTED)))
      .groupBy(sales.id);
    const dias: number[] = [];
    for (const h of hist) {
      const d = daysBetween(sigDate(h.details, h.data), h.entrou.slice(0, 10));
      if (d != null && d >= 0 && d <= 365) dias.push(d);
    }
    dias.sort((a, b) => a - b);
    if (!dias.length) return { mediana: 14, p75: 21, p90: 30, amostra: 0 };
    const at = (q: number) => dias[Math.min(dias.length - 1, Math.floor(dias.length * q))]!;
    return { mediana: at(0.5), p75: at(0.75), p90: at(0.9), amostra: dias.length };
  }

  async function closeForecast(month: string, scope: SellerScope, services: string[], target = 0) {
    const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Lisbon" });
    const wd = monthWorkdays(month, today);
    const mesIni = `${month}-01`;
    const mesFim = `${month}-31`;
    const mesAtual = today.slice(0, 7);
    const passado = month < mesAtual;
    const futuro = month > mesAtual;

    // 1) Ja em fornecimento dentro do mes.
    const real = (await suppliedOn(mesIni, mesFim, scope, services)).length;

    // 2) Pendentes: assinadas, ainda nao em fornecimento e nao anuladas.
    const pendentes = await db
      .select({ data: sales.date, details: sales.details })
      .from(sales)
      .where(and(sellerWhere(scope), inArray(sales.service, services), notInArray(sales.status, FORECAST_EXCLUDED), notInArray(sales.status, COUNTED)));

    // Tempo tipico (mediana) entre a assinatura e a entrada em fornecimento, nas
    // vendas do mesmo ambito que ja fecharam. Exclui as absurdas (>1 ano).
    const ciclo = await cicloFecho(scope, services);

    // Uma pendente entra este mes se ainda houver janela para fechar: ou ja passou
    // do ciclo tipico (esta atrasada, conta como fluxo que ainda pode entrar), ou
    // esta dentro do prazo normal e o ciclo ainda cabe nos dias uteis que faltam.
    let entram = 0;
    for (const v of pendentes) {
      // Num mes ja fechado so conta o que realmente entrou: o que ficou pendente
      // perdeu o comboio, nao se projeta.
      if (passado) continue;
      const sg = sigDate(v.details, v.data);
      if (sg > mesFim) continue;
      const idade = daysBetween(sg, today);
      if (idade == null || idade < 0) continue;
      if (idade >= ciclo.mediana || idade + ciclo.mediana <= wd.remaining + wd.elapsed) entram++;
    }

    // 3) Vendas que ainda se assinam ao ritmo medio dos dias uteis decorridos.
    const noMes = and(gte(sales.date, mesIni), lte(sales.date, mesFim), sellerWhere(scope), inArray(sales.service, services));
    const assinadasMes = Number(
      (
        await db
          .select({ n: sql<number>`count(*)` })
          .from(sales)
          .where(and(noMes, notInArray(sales.status, FORECAST_EXCLUDED)))
      )[0]?.n ?? 0,
    );
    const porDia = wd.elapsed ? assinadasMes / wd.elapsed : 0;
    // Num mes passado nao se assina mais nada: a parcela so existe no mes a decorrer.
    const aindaAssinam = passado ? 0 : Math.round(porDia * wd.remaining);

    const previsto = Math.round((real + entram + aindaAssinam) * 10) / 10;
    return {
      today,
      estado: passado ? "fechado" : futuro ? "futuro" : "a decorrer",
      janela: { workdays: wd.total, elapsed: wd.elapsed, remaining: wd.remaining },
      real,
      previsto,
      ciclo: ciclo.mediana,
      amostra: ciclo.amostra,
      pendentes: pendentes.length,
      pendentesEntram: entram,
      aindaAssinam,
      target,
      progresso: target > 0 ? real / target : null,
    };
  }

  /** Data da assinatura do contrato (details.signatureDate), com a data da venda como recurso. */
  function sigDate(details: unknown, fallback: string): string {
    const d = details as Record<string, unknown> | null;
    const sg = d && typeof d.signatureDate === "string" ? d.signatureDate : null;
    return sg && /^\d{4}-\d{2}-\d{2}/.test(sg) ? sg.slice(0, 10) : fallback;
  }

  /** Dias entre duas datas YYYY-MM-DD. */
  function daysBetween(a: string, b: string): number | null {
    const pa = Date.parse(a + "T00:00:00Z");
    const pb = Date.parse(b + "T00:00:00Z");
    if (Number.isNaN(pa) || Number.isNaN(pb)) return null;
    return Math.round((pb - pa) / 86400000);
  }

  /** Por defeito, os painéis, rankings e gráficos só contabilizam vendas LUZ e DUAL (MEDEM tem a sua própria aba). */
  const DEFAULT_SERVICES = ["LUZ", "DUAL"];
  const servicesInput = z.array(z.enum(getServiceLabels(gold) as [string, ...string[]])).min(1).optional();

  /**
   * Vendedor(es) a filtrar: um id, uma equipa ou todos (null).
   * Numa equipa, cada venda conta para a equipa onde o vendedor estava na data da venda; o chefe conta sempre.
   */
  type SellerScope = number | { teamId: number; leaderId: number | null } | null;

  /** A venda pertence à equipa: é do chefe ou o vendedor era membro na data da venda. */
  function inTeamAtSaleDate(teamId: number, leaderId: number | null) {
    return sql`(${sales.sellerId} = ${leaderId ?? -1} or exists (select 1 from team_memberships tm where tm.team_id = ${teamId} and tm.employee_id = ${sales.sellerId} and tm.start_date <= ${sales.date} and (tm.end_date is null or tm.end_date >= ${sales.date})))`;
  }

  function sellerWhere(scope: SellerScope) {
    const seller = scope == null ? undefined : typeof scope === "number"
      ? eq(sales.sellerId, scope) : inTeamAtSaleDate(scope.teamId, scope.leaderId);
    return and(seller, crmServiceScope(gold, sales.service));
  }

  /** Ids de quem esteve na equipa em algum dia entre `from` e `to` (o chefe incluído). Usado nas metas. */
  async function teamIdsInPeriod(scope: { teamId: number; leaderId: number | null }, from: string, to: string) {
    const m = await db
      .select({ id: teamMemberships.employeeId })
      .from(teamMemberships)
      .where(and(eq(teamMemberships.teamId, scope.teamId), lte(teamMemberships.startDate, to), sql`(${teamMemberships.endDate} is null or ${teamMemberships.endDate} >= ${from})`));
    return [...new Set([scope.leaderId, ...m.map((x) => x.id)].filter((x): x is number => x != null))];
  }

  /** Admin: funcionário escolhido; senão, a equipa escolhida; senão, todos. Vendedor: só o próprio. */
  async function resolveScope(context: { role: string; user: { id: string }; employeeId?: number | null }, sellerId?: number | null, teamId?: number | null): Promise<SellerScope> {
    if (gold) {
      if (!isOperatorDirector(context.role)) return (await operatorEmployeeId(context.user.id, "goldenergy")) ?? -1;
      if (!sellerId) return null;
      const [seller] = await db.select({ id: employees.id }).from(employees).where(and(eq(employees.operator, "goldenergy"), eq(employees.id, sellerId)));
      return seller?.id ?? -1;
    }
    if (context.role === "vendedor") return context.employeeId ?? -1;
    if (context.role === "chefe") {
      if (!context.employeeId) return -1;
      const led = await db.select({ id: teams.id }).from(teams).where(eq(teams.leaderId, context.employeeId));
      if (!led.length) return context.employeeId;
      return { teamId: led[0].id, leaderId: context.employeeId };
    }
    if (sellerId) return sellerId;
    if (teamId) {
      const [t] = await db.select({ leaderId: teams.leaderId }).from(teams).where(eq(teams.id, teamId));
      return { teamId, leaderId: t?.leaderId ?? null };
    }
    return null;
  }

  /** Todas as chaves de mês (YYYY-MM) entre `start` e `end`, inclusive. */
  function monthRangeKeys(start: string, end: string) {
    const out: string[] = [];
    let y = Number(start.slice(0, 4));
    let m = Number(start.slice(5, 7));
    const ey = Number(end.slice(0, 4));
    const em = Number(end.slice(5, 7));
    while ((y < ey || (y === ey && m <= em)) && out.length < 600) {
      out.push(`${y}-${String(m).padStart(2, "0")}`);
      if (++m > 12) {
        m = 1;
        y++;
      }
    }
    return out;
  }

  /** Filtro de local da venda: distrito e/ou concelho (opcionais). */
  type PlaceFilter = { district?: string | null; municipality?: string | null };

  async function salesReport(months: number, sellerId: SellerScope, end?: string, services: string[] = DEFAULT_SERVICES, place: PlaceFilter = {}) {
    const sellerCond = sellerWhere(sellerId);
    // months = 0 → "todos os meses": desde a primeira venda no âmbito até ao mês escolhido.
    let keys: string[];
    if (months === 0) {
      const endKey = monthKeys(1, end)[0];
      const [first] = await db.select({ d: sql<string | null>`min(${sales.date})` }).from(sales).where(sellerCond);
      keys = monthRangeKeys((first?.d ?? `${endKey}-01`).slice(0, 7), endKey);
    } else {
      keys = monthKeys(months, end);
    }
    const from = `${keys[0]}-01`;
    const to = `${keys.at(-1)}-31`;
    const rows = await db
      .select({
        id: sales.id,
        date: sales.date,
        total: sales.total,
        status: sales.status,
        sellerId: sales.sellerId,
        sellerName: employees.name,
        sellerPhoto: employees.photoKey,
        clientId: sales.clientId,
        clientName: clients.name,
        service: sales.service,
        oldSupplier: sql<string | null>`json_extract(${sales.details}, '$.oldSupplier')`,
        ddc: sql<number | null>`json_extract(${sales.details}, '$.ddc')`,
        fe: sql<number | null>`json_extract(${sales.details}, '$.fe')`,
        svc: sql<number | null>`json_extract(${sales.details}, '$.pel')`,
        consent: sql<number | null>`json_extract(${sales.details}, '$.consent')`,
        contractMonths: sql<number | null>`cast(json_extract(${sales.details}, '$.contractDuration') as real)`,
        district: sql<string | null>`json_extract(${sales.details}, '$.district')`,
        municipality: sql<string | null>`json_extract(${sales.details}, '$.municipality')`,
      })
      .from(sales)
      .innerJoin(clients, eq(clients.id, sales.clientId))
      .leftJoin(employees, eq(employees.id, sales.sellerId))
      .where(and(gte(sales.date, from), lte(sales.date, to), sellerCond, inArray(sales.service, services)))
      .then((list) => (place.district || place.municipality ? list.filter((r) => matchesPlace(r, place.district, place.municipality)) : list));
    const counted = rows.filter((r) => COUNTED.includes(r.status));
    const byMonth = keys.map((k) => {
      const m = counted.filter((r) => r.date.startsWith(k));
      return { month: k, total: m.reduce((s, r) => s + r.total, 0), orders: m.length };
    });
    const sellerMap = new Map<string, { name: string; photoKey: string | null; total: number; orders: number }>();
    const clientMap = new Map<number, { name: string; total: number; orders: number }>();
    const districtMap = new Map<string, number>();
    const concelhoMap = new Map<string, number>();
    for (const r of counted) {
      const sk = r.sellerName ?? "Sem vendedor";
      const s = sellerMap.get(sk) ?? { name: sk, photoKey: r.sellerPhoto, total: 0, orders: 0 };
      s.total += r.total;
      s.orders++;
      sellerMap.set(sk, s);
      const c = clientMap.get(r.clientId) ?? { name: r.clientName, total: 0, orders: 0 };
      c.total += r.total;
      c.orders++;
      clientMap.set(r.clientId, c);
      districtMap.set(r.district?.trim() || "Sem distrito", (districtMap.get(r.district?.trim() || "Sem distrito") ?? 0) + 1);
      concelhoMap.set(r.municipality?.trim() || "Sem concelho", (concelhoMap.get(r.municipality?.trim() || "Sem concelho") ?? 0) + 1);
    }
    const statusMap: Record<string, { count: number; total: number }> = {};
    for (const r of rows) {
      statusMap[r.status] ??= { count: 0, total: 0 };
      statusMap[r.status].count++;
      statusMap[r.status].total += r.total;
    }
    // Antigo comercializador: vendas do período em todos os estados, exceto Baixa, Pedido de Baixa e Anulado.
    // Inclui MEDEM (e qualquer serviço), para a aba de Análise MEDEM ter os seus próprios comercializadores.
    const supMap = new Map<string, { name: string; count: number; counted: number }>();
    for (const r of rows) {
      if (SUPPLIER_EXCLUDED_STATUS.includes(r.status)) continue;
      const name = normalizeSupplier(r.oldSupplier);
      const x = supMap.get(name) ?? { name, count: 0, counted: 0 };
      x.count++;
      if (COUNTED.includes(r.status)) x.counted++;
      supMap.set(name, x);
    }
    const supTotal = [...supMap.values()].reduce((n, x) => n + x.count, 0);
    const total = counted.reduce((s, r) => s + r.total, 0);
    return {
      quality: await saleQuality(rows, end),
      byOldSupplier: [...supMap.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).map((x) => ({ ...x, share: supTotal ? x.count / supTotal : 0 })),
      byTeam: await teamRanking(counted, end),
      byMonth,
      bySeller: localWithPhotos([...sellerMap.values()].sort((a, b) => b.orders - a.orders)),
      topClients: [...clientMap.values()].sort((a, b) => b.orders - a.orders).slice(0, 8),
      byDistrict: [...districtMap.entries()].map(([name, orders]) => ({ name, orders })).sort((a, b) => b.orders - a.orders || a.name.localeCompare(b.name)),
      byConcelho: [...concelhoMap.entries()].map(([name, orders]) => ({ name, orders })).sort((a, b) => b.orders - a.orders || a.name.localeCompare(b.name)),
      byStatus: Object.entries(statusMap).map(([status, v]) => ({ status, ...v })),
      total,
      orders: counted.length,
      avgTicket: counted.length ? total / counted.length : 0,
    };
  }

  /** Percentagem de vendas com `value` num campo SIM/NÃO, sobre as vendas que têm esse campo respondido. */
  function yesNoRate(rows: { [k: string]: unknown }[], key: string, value: 0 | 1) {
    const answered = rows.filter((r) => r[key] === 0 || r[key] === 1 || r[key] === "0" || r[key] === "1");
    const hits = answered.filter((r) => Number(r[key]) === value).length;
    return { hits, base: answered.length, rate: answered.length ? hits / answered.length : null };
  }

  /** Data ISO + `n` meses (o dia é ajustado ao fim do mês quando não existe, ex.: 30/11 + 3 → 28/02). */
  function addMonthsIso(d: string, n: number) {
    const [y, m, day] = d.split("-").map(Number);
    const t = new Date(Date.UTC(y, m - 1 + n, 1));
    const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
    t.setUTCDate(Math.min(day, last));
    return t.toISOString().slice(0, 10);
  }

  /**
   * Chargeback e baixas, sobre as vendas registadas no período (com os filtros aplicados), pelo estado principal (luz):
   * - Chargeback: das vendas que chegaram a "Em Fornecimento", as que passaram a "Baixa" dentro do prazo do contrato (meses da Duração do Contrato da venda).
   * - Baixas: das vendas registadas, as que estão ou estiveram em "Baixa". "Pedido de Baixa" não conta em nenhuma.
   */
  async function churn(rows: { id: number; status: string; contractMonths?: number | null }[], periodEnd?: string) {
    const ids = rows.map((r) => r.id);
    const hist = ids.length
      ? await db
          .select({ saleId: saleStatusHistory.saleId, status: saleStatusHistory.status, on: saleStatusHistory.changedOn })
          .from(saleStatusHistory)
          .where(and(inArray(saleStatusHistory.saleId, ids), eq(saleStatusHistory.energy, "luz"), inArray(saleStatusHistory.status, ["Em Fornecimento", "Baixa"])))
      : [];
    // Limite da janela de maturing: fim do período do relatório, ou hoje se não definido.
    const cutoff = periodEnd ? `${periodEnd}-31` : new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Lisbon" });
    let supplied = 0;
    let chargeback = 0;
    let maturing = 0;
    let baixas = 0;
    for (const r of rows) {
      const h = hist.filter((x) => x.saleId === r.id);
      const baixaDates = h.filter((x) => x.status === "Baixa").map((x) => x.on);
      if (r.status === "Baixa" || baixaDates.length) baixas++;
      const first = h.filter((x) => x.status === "Em Fornecimento").map((x) => x.on).sort()[0];
      if (!first) continue;
      supplied++;
      // Prazo do contrato: os meses indicados na venda; 3 meses por omissão quando nao preenchido.
      const months = r.contractMonths != null && r.contractMonths > 0 ? Math.round(r.contractMonths) : 3;
      const limit = addMonthsIso(first, months);
      if (baixaDates.some((d) => d >= first && d <= limit)) chargeback++;
      else if (limit > cutoff) maturing++;
    }
    return {
      chargeback: { hits: chargeback, base: supplied, maturing, rate: supplied ? chargeback / supplied : null },
      baixas: { hits: baixas, base: rows.length, rate: rows.length ? baixas / rows.length : null },
    };
  }

  /**
   * Indicadores de qualidade sobre as vendas registadas no período (com os filtros aplicados),
   * excluindo as anuladas: taxa de DDC e de FE (SIM), taxa de Robinson (Consentimento = NÃO),
   * média de dias entre a data da venda e a primeira passagem a "Control", chargeback e baixas.
   */
  const PEL_EXCLUDED = ["Baixa", "Pedido de Baixa", "Anulado"];

  async function saleQuality(allRows: { id: number; date: string; status: string; ddc: unknown; fe: unknown; svc: unknown; consent: unknown; contractMonths?: number | null }[], periodEnd?: string) {
    const rows = allRows.filter((r) => r.status !== "Anulado");
    const ids = rows.map((r) => r.id);
    const control = ids.length
      ? await db
          .select({ saleId: saleStatusHistory.saleId, on: sql<string>`min(${saleStatusHistory.changedOn})` })
          .from(saleStatusHistory)
          .where(and(inArray(saleStatusHistory.saleId, ids), eq(saleStatusHistory.status, "Control"), eq(saleStatusHistory.energy, "luz")))
          .groupBy(saleStatusHistory.saleId)
      : [];
    const byId = new Map(rows.map((r) => [r.id, r.date]));
    const days = control
      .map((c) => {
        const d = byId.get(c.saleId);
        return d ? Math.max(0, Math.round((Date.parse(`${c.on}T00:00:00Z`) - Date.parse(`${d}T00:00:00Z`)) / 86400000)) : null;
      })
      .filter((x): x is number => x != null);
    const pelRows = allRows.filter((r) => !PEL_EXCLUDED.includes(r.status));
    return {
      registered: rows.length,
      ddc: yesNoRate(rows, "ddc", 1),
      fe: yesNoRate(rows, "fe", 1),
      pel: yesNoRate(pelRows, "svc", 1),
      robinson: yesNoRate(rows, "consent", 0),
      contractDays: days.length ? days.reduce((a, b) => a + b, 0) / days.length : null,
      contractBase: days.length,
      ...(await churn(rows, periodEnd)),
    };
  }

  /**
   * Ranking dos chefes de equipa: vendas contabilizadas do chefe e dos membros.
   * Cada venda conta para a equipa onde o vendedor estava na data da venda.
   */
  async function teamRanking(counted: { sellerId: number | null; date: string }[], end?: string) {
    const list = await db
      .select({ id: teams.id, name: teams.name, color: teams.color, leaderId: teams.leaderId, leaderName: employees.name, photoKey: employees.photoKey })
      .from(teams)
      .leftJoin(employees, eq(employees.id, teams.leaderId));
    if (!list.length) return [];
    const members = await db.select().from(teamMemberships);
    // Períodos de atividade: uma equipa só conta nos meses em que esteve aberta.
    // Sem isto, uma equipa criada em abril aparecia em janeiro por ter vendas de membros.
    const allPeriods = await db.select().from(teamPeriods);
    // Conta os elementos de cada equipa no fim do período escolhido (fim do mês `end`).
    const asOf = end ? `${end}-31` : new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Lisbon" });
    const rows = list.map((t) => {
      const mine = members.filter((m) => m.teamId === t.id);
      const memberCount = new Set(mine.filter((m) => m.startDate <= asOf && (m.endDate == null || m.endDate >= asOf)).map((m) => m.employeeId)).size;
      // Período de vida da equipa: interseta os períodos registados com a janela analisada.
      const teamPeriodsList = allPeriods.filter((p) => p.teamId === t.id);
      const openFrom = teamPeriodsList.length ? teamPeriodsList.map((p) => p.startDate).sort()[0] : null;
      const openTo = teamPeriodsList.length
        ? teamPeriodsList.filter((p) => p.endDate == null).length
          ? null
          : teamPeriodsList.map((p) => p.endDate!).sort().at(-1)!
        : null;
      const orders = counted.filter(
        (r) =>
          r.sellerId != null &&
          // A venda tem de cair dentro do período de atividade da equipa.
          (openFrom == null || r.date >= openFrom) &&
          (openTo == null || r.date <= openTo) &&
          (r.sellerId === t.leaderId || mine.some((m) => m.employeeId === r.sellerId && m.startDate <= r.date && (m.endDate == null || m.endDate >= r.date))),
      ).length;
      return { teamId: t.id, teamName: t.name, color: t.color, name: t.leaderName ?? "Sem chefe", photoKey: t.photoKey, memberCount, orders, openFrom, openTo };
    });
    // Só entram equipas abertas no período e com vendas em fornecimento.
    return localWithPhotos(rows.filter((t) => t.orders > 0).sort((a, b) => b.orders - a.orders || a.teamName.localeCompare(b.teamName)));
  }

  type Bucket = { key: string; label: string; from: string; to: string };

  /**
   * Períodos do gráfico de evolução, ancorados no mês escolhido:
   * diária = todos os dias do mês; semanal = 12 semanas (seg–dom) até ao fim do mês; mensal = 12 meses até ao mês.
   * No mês atual, o fim é hoje.
   */
  function evolutionBuckets(granularity: "dia" | "semana" | "mes", month: string): Bucket[] {
    const today = iso(new Date());
    const first = utc(`${month}-01`);
    const last = addDays(new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 1)), -1);
    const end = iso(last) > today && `${month}-01` <= today ? utc(today) : last;
    if (granularity === "dia") {
      const out: Bucket[] = [];
      for (let d = first; d <= end; d = addDays(d, 1)) out.push({ key: iso(d), label: ddmm(d), from: iso(d), to: iso(d) });
      return out;
    }
    if (granularity === "semana") {
      const monday = addDays(end, -((end.getUTCDay() + 6) % 7));
      const out: Bucket[] = [];
      for (let i = 11; i >= 0; i--) {
        const a = addDays(monday, -7 * i);
        const b = addDays(a, 6);
        out.push({ key: iso(a), label: `${ddmm(a)}–${ddmm(b)}`, from: iso(a), to: iso(b) });
      }
      return out;
    }
    return monthKeys(12, month).map((k) => ({ key: k, label: `${MONTHS_PT[Number(k.slice(5, 7)) - 1]} ${k.slice(2, 4)}`, from: `${k}-01`, to: `${k}-31` }));
  }

  /**
   * Datas em que as vendas passaram a "Em Fornecimento" (última entrada nesse estado, energia principal),
   * entre `from` e `to`. Só conta vendas que continuam em fornecimento; o vendedor/equipa e o tipo aplicam-se à venda.
   */
  async function suppliedOn(from: string, to: string, scope: SellerScope, services: string[]) {
    const rows = await db
      .select({ on: sql<string>`max(${saleStatusHistory.changedOn})` })
      .from(saleStatusHistory)
      .innerJoin(sales, eq(sales.id, saleStatusHistory.saleId))
      .where(and(eq(saleStatusHistory.energy, "luz"), inArray(saleStatusHistory.status, COUNTED), notInArray(sales.status, gold ? [...FORECAST_EXCLUDED, GOLD_LUZ_NOT_CONVERTED] : FORECAST_EXCLUDED), sellerWhere(scope), inArray(sales.service, services)))
      .groupBy(saleStatusHistory.saleId);
    return rows.map((r) => r.on).filter((d) => d >= from && d <= to);
  }

  /** Última passagem a Baixa por venda que continua nesse estado, pela energia principal. */
  async function baixasOn(from: string, to: string, scope: SellerScope, services: string[]) {
    const on = sql<string>`max(${saleStatusHistory.changedOn})`;
    return db
      .select({ on })
      .from(saleStatusHistory)
      .innerJoin(sales, eq(sales.id, saleStatusHistory.saleId))
      .where(and(eq(saleStatusHistory.energy, "luz"), eq(saleStatusHistory.status, "Baixa"), eq(sales.status, "Baixa"), sellerWhere(scope), inArray(sales.service, services)))
      .groupBy(saleStatusHistory.saleId)
      .having(and(gte(on, from), lte(on, to)));
  }

  async function evolutionReport(granularity: "dia" | "semana" | "mes" | "todos", month: string, sellerId: SellerScope, services: string[] = DEFAULT_SERVICES) {
    let buckets: Bucket[];
    if (granularity === "todos") {
      // Todos os meses: desde a primeira venda no âmbito até ao mês escolhido.
      const [first] = await db.select({ d: sql<string | null>`min(${sales.date})` }).from(sales).where(sellerWhere(sellerId));
      buckets = monthRangeKeys((first?.d ?? `${month}-01`).slice(0, 7), month).map((k) => ({ key: k, label: `${MONTHS_PT[Number(k.slice(5, 7)) - 1]} ${k.slice(2, 4)}`, from: `${k}-01`, to: `${k}-31` }));
    } else {
      buckets = evolutionBuckets(granularity, month);
    }
    const from = buckets[0].from;
    const to = buckets.at(-1)!.to;
    const rows = await db
      .select({ date: sales.date })
      .from(sales)
      .where(and(gte(sales.date, from), lte(sales.date, to), sellerWhere(sellerId), inArray(sales.service, services)));
    const [supRows, baixaRows] = await Promise.all([
      suppliedOn(from, to, sellerId, services),
      baixasOn(from, to, sellerId, services),
    ]);
    let cumIns = 0;
    let cumSup = 0;
    let cumBaixas = 0;
    const series = buckets.map((b) => {
      const inserted = rows.filter((r) => r.date >= b.from && r.date <= b.to).length;
      const supplied = supRows.filter((d) => d >= b.from && d <= b.to).length;
      const baixas = baixaRows.filter((r) => r.on >= b.from && r.on <= b.to).length;
      cumIns += inserted;
      cumSup += supplied;
      cumBaixas += baixas;
      return { ...b, inserted, supplied, baixas, rate: inserted ? supplied / inserted : null, cumInserted: cumIns, cumSupplied: cumSup, cumBaixas };
    });
    // Ritmo do mês escolhido (independente da granularidade): média por dia útil e previsão de fecho.
    const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Lisbon" });
    const wd = monthWorkdays(month, today);
    const [{ n: mInsN }] = await db
      .select({ n: sql<number>`count(*)` })
      .from(sales)
      .where(and(gte(sales.date, `${month}-01`), lte(sales.date, `${month}-31`), sellerWhere(sellerId), inArray(sales.service, services), notInArray(sales.status, FORECAST_EXCLUDED)));
    const mIns = Number(mInsN);
    const mSup = (await suppliedOn(`${month}-01`, `${month}-31`, sellerId, services)).length;
    const avgIns = wd.elapsed ? mIns / wd.elapsed : 0;
    const avgSup = wd.elapsed ? mSup / wd.elapsed : 0;
    const pace = {
      month,
      workdays: wd.total,
      elapsed: wd.elapsed,
      remaining: wd.remaining,
      holidays: wd.holidays,
      inserted: mIns,
      supplied: mSup,
      avgInserted: avgIns,
      avgSupplied: avgSup,
      forecastInserted: Math.round(mIns + avgIns * wd.remaining),
      forecastSupplied: Math.round(mSup + avgSup * wd.remaining),
    };
    const [{ total: metaN } = { total: 0 }] = await db
      .select({ total: sql<number>`coalesce(sum(${salesTargets.target}),0)` })
      .from(salesTargets)
      .where(and(eq(salesTargets.month, month), await targetWhere(sellerId, month)));
    const meta = Number(metaN ?? 0);
    const previsao = await closeForecast(month, sellerId, services, meta);
    const best = series.reduce<(typeof series)[number] | null>((m, x) => (x.inserted > (m?.inserted ?? 0) ? x : m), null);
    return {
      granularity,
      from,
      to,
      series,
      inserted: cumIns,
      supplied: cumSup,
      baixas: cumBaixas,
      rate: cumIns ? cumSup / cumIns : null,
      avgInserted: series.length ? cumIns / series.length : 0,
      avgSupplied: series.length ? cumSup / series.length : 0,
      best: best ? { label: best.label, inserted: best.inserted } : null,
      pace,
      previsao,
    };
  }

  /** Metas a somar: as do vendedor, as de quem esteve na equipa nesse mês, ou todas. */
  async function targetWhere(scope: SellerScope, month: string) {
    if (scope == null) return undefined;
    if (typeof scope === "number") return eq(salesTargets.sellerId, scope);
    const ids = await teamIdsInPeriod(scope, `${month}-01`, `${month}-31`);
    return ids.length ? inArray(salesTargets.sellerId, ids) : sql`0`;
  }

  /**
   * Centro de custos: quanto custa cada departamento num mes.
   *
   * Quatro rubricas, todas do mes escolhido:
   *  - massa salarial  — salario base das pessoas ativas nesse mes (pela admissao/saida)
   *  - pagamentos      — comissoes e outros pagamentos com mes de referencia igual
   *  - adiantamentos   — adiantamentos feitos no mes (data do adiantamento)
   *  - frota           — consumos dos cartoes + manutencoes, atribuidos ao funcionario
   *                      ligado ao consumo/cartao/viatura
   * O total compara-se com o do mes anterior. Custos sem departamento caem em
   * "Sem departamento" (nao desaparecem do total).
   */
  const procedures = {
    evolution: reportView("/evolucao")
      .input(z.object({ granularity: z.enum(["dia", "semana", "mes", "todos"]), month: z.string().regex(/^\d{4}-\d{2}$/), sellerId: z.number().nullable().optional(), teamId: z.number().nullable().optional(), services: servicesInput }))
      .handler(async ({ input, context }) => {
        if (!gold && context.role === "rh") return null;
        return evolutionReport(input.granularity, input.month, await resolveScope(context, input.sellerId, input.teamId), input.services);
      }),
    dashboard: reportView("/").input(z.object({ month: z.string().regex(/^\d{4}-\d{2}$/).optional(), months: z.number().int().min(0).max(240).optional(), sellerId: z.number().nullable().optional(), teamId: z.number().nullable().optional(), services: servicesInput }).optional()).handler(async ({ input, context }) => {
      const all = !input?.month;
      const month = input?.month || new Date().toISOString().slice(0, 7);
      const showSales = gold || context.role !== "rh";
      const showHr = !gold && context.role !== "vendedor";
      let salesData = null;
      let monthData = null;
      let target = 0;
      if (showSales) {
        const sellerId = await resolveScope(context, input?.sellerId, input?.teamId);
        // Sem mês escolhido: o período do gráfico passa a ser o histórico completo.
        salesData = await salesReport(all ? 0 : (input?.months ?? 6), sellerId, month, input?.services);
        monthData = all ? salesData : await salesReport(1, sellerId, month, input?.services);
        const t = await db
          .select({ total: sql<number>`coalesce(sum(${salesTargets.target}),0)` })
          .from(salesTargets)
          .where(and(eq(salesTargets.month, month), await targetWhere(sellerId, month)));
        target = Number(t[0]?.total ?? 0);
      }
      // Contagem de vendas "Em Fornecimento" (as metas são por número de vendas).
      // Com "todos os meses" o total é o do período inteiro, não o de um mês.
      const monthTotal = all ? (salesData?.orders ?? 0) : (salesData?.byMonth.find((m) => m.month === month)?.orders ?? 0);
      const prevMonth = all ? 0 : (salesData?.byMonth.at(-2)?.orders ?? 0);
      return {
        role: context.role,
        month,
        all,
        sales: salesData && monthData ? { ...salesData, monthTotal, prevMonth, target, month: monthData } : null,
        hr: showHr ? await hrReport() : null,
      };
    }),
    sales: reportView("/relatorios")
      .input(
        z.object({
          months: z.number().int().min(0).max(240),
          month: z.string().regex(/^\d{4}-\d{2}$/).optional(),
          sellerId: z.number().nullable().optional(),
          teamId: z.number().nullable().optional(),
          services: servicesInput,
          district: z.string().max(80).nullable().optional(),
          municipality: z.string().max(80).nullable().optional(),
        }),
      )
      .handler(async ({ input, context }) => {
        if (!gold && context.role === "rh") return null;
        return salesReport(input.months, await resolveScope(context, input.sellerId, input.teamId), input.month, input.services, { district: input.district, municipality: input.municipality });
      }),
    compare: reportView("/comparativo")
      .input(z.object({ month: z.string().regex(/^\d{4}-\d{2}$/).optional(), months: z.number().int().min(0).max(240).optional(), sellerId: z.number().nullable().optional(), teamId: z.number().nullable().optional(), services: servicesInput }))
      .handler(async ({ input, context }) => {
        if (!gold && context.role === "rh") return null;
        const scope = await resolveScope(context, input.sellerId, input.teamId);
        const month = input.month ?? new Date().toISOString().slice(0, 7);
        const months = input.months ?? 1;
        const svc = input.services;

        const summarize = async (key: string) => {
          const r = await salesReport(1, scope, key, svc);
          const registered = r.byStatus.reduce((s, x) => s + x.count, 0);
          return {
            key,
            orders: r.orders,
            registered,
            total: r.total,
            avgTicket: r.avgTicket,
            success: registered ? r.orders / registered : null,
            quality: r.quality,
          };
        };

        const [ref, prev, lastYear] = await Promise.all([summarize(month), summarize(shiftMonthKey(month, -1)), summarize(shiftMonthKey(month, -12))]);

        // Ano vs ano: meses de janeiro até ao mês escolhido, no ano atual e no anterior.
        const mIdx = Number(month.slice(5, 7));
        const prevYearKey = `${Number(month.slice(0, 4)) - 1}-${month.slice(5, 7)}`;
        const [curYear, prevYear] = await Promise.all([salesReport(mIdx, scope, month, svc), salesReport(mIdx, scope, prevYearKey, svc)]);

        // Equipas, vendedores, comercializador, local: mês a mês (mesmo período dos filtros de Vendas).
        const period = await salesReport(months, scope, month, svc);

        return {
          months: { ref, prev, lastYear },
          years: {
            current: { year: month.slice(0, 4), byMonth: curYear.byMonth, total: curYear.total, orders: curYear.orders, avgTicket: curYear.avgTicket },
            previous: { year: String(Number(month.slice(0, 4)) - 1), byMonth: prevYear.byMonth, total: prevYear.total, orders: prevYear.orders, avgTicket: prevYear.avgTicket },
          },
          teams: period.byTeam,
          sellers: period.bySeller,
          suppliers: period.byOldSupplier,
          statuses: period.byStatus,
          districts: period.byDistrict,
          concelhos: period.byConcelho,
        };
      }),
    medem: reportView("/medem")
      .input(z.object({ month: z.string().regex(/^\d{4}-\d{2}$/).optional(), months: z.number().int().min(0).max(240).optional(), sellerId: z.number().nullable().optional(), teamId: z.number().nullable().optional(), district: z.string().max(80).nullable().optional(), municipality: z.string().max(80).nullable().optional() }))
      .handler(async ({ input, context }) => {
        if (!gold && context.role === "rh") return null;
        const scope = await resolveScope(context, input.sellerId, input.teamId);
        const month = input.month ?? new Date().toISOString().slice(0, 7);
        const months = input.months ?? 1;
        const medemSvc = ["MEDEM"];
        const place = { district: input.district, municipality: input.municipality };

        // Base report filtered to MEDEM only.
        const base = await salesReport(months, scope, month, medemSvc, place);

        // MEDEM-specific breakdowns: tipo, estado da proposta, pontos, crédito.
        let keys: string[];
        if (months === 0) {
          const endKey = monthKeys(1, month)[0];
          const sellerCond = sellerWhere(scope);
          const [first] = await db.select({ d: sql<string | null>`min(${sales.date})` }).from(sales).where(sellerCond);
          keys = monthRangeKeys((first?.d ?? `${endKey}-01`).slice(0, 7), endKey);
        } else {
          keys = monthKeys(months, month);
        }
        const from = `${keys[0]}-01`;
        const to = `${keys.at(-1)}-31`;
        const sellerCond = sellerWhere(scope);
        const medemRows = await db
          .select({
            tipo: sql<string | null>`json_extract(${sales.details}, '$.tipo')`,
            proposalStatus: sql<string | null>`json_extract(${sales.details}, '$.proposalStatus')`,
            points: sql<number | null>`cast(json_extract(${sales.details}, '$.points') as real)`,
            credit: sql<number | null>`cast(json_extract(${sales.details}, '$.credit') as real)`,
            consumption: sql<number | null>`cast(json_extract(${sales.details}, '$.consumption') as real)`,
            status: sales.status,
            month: sql<string>`substr(${sales.date}, 1, 7)`,
            sellerName: employees.name,
            district: sql<string | null>`json_extract(${sales.details}, '$.district')`,
            municipality: sql<string | null>`json_extract(${sales.details}, '$.municipality')`,
          })
          .from(sales)
          .leftJoin(employees, eq(employees.id, sales.sellerId))
          .where(and(gte(sales.date, from), lte(sales.date, to), sellerCond, eq(sales.service, "MEDEM")))
          .then((list) => (place.district || place.municipality ? list.filter((r) => matchesPlace(r, place.district, place.municipality)) : list));

        const tipoMap = new Map<string, { name: string; count: number }>();
        const propMap = new Map<string, { name: string; count: number }>();
        const monthConsMap = new Map<string, number>();
        const sellerConsMap = new Map<string, number>();
        let totalPoints = 0;
        let totalCredit = 0;
        let totalConsumption = 0;
        let consumptionCount = 0;
        for (const r of medemRows) {
          const t = (r.tipo || "Sem tipo").trim();
          const x = tipoMap.get(t) ?? { name: t, count: 0 };
          x.count++;
          tipoMap.set(t, x);
          const ps = (r.proposalStatus || "Sem estado").trim();
          const y = propMap.get(ps) ?? { name: ps, count: 0 };
          y.count++;
          propMap.set(ps, y);
          if (r.points) totalPoints += Number(r.points);
          if (r.credit) totalCredit += Number(r.credit);
          if (r.consumption) {
            const c = Number(r.consumption);
            totalConsumption += c;
            consumptionCount++;
            monthConsMap.set(r.month, (monthConsMap.get(r.month) ?? 0) + c);
            if (r.sellerName) sellerConsMap.set(r.sellerName, (sellerConsMap.get(r.sellerName) ?? 0) + c);
          }
        }

        const sellersById = new Map(base.bySeller.map((s) => [s.id, s.name]));

        return {
          ...base,
          byTipo: [...tipoMap.values()].sort((a, b) => b.count - a.count).map((x) => ({ ...x, share: medemRows.length ? x.count / medemRows.length : 0 })),
          byProposalStatus: [...propMap.values()].sort((a, b) => b.count - a.count).map((x) => ({ ...x, share: medemRows.length ? x.count / medemRows.length : 0 })),
          byMonthConsumption: keys.map((k) => ({ month: k, consumption: Math.round((monthConsMap.get(k) ?? 0) * 10) / 10 })),
          bySellerConsumption: [...sellerConsMap.entries()]
            .map(([id, c]) => ({ name: sellersById.get(id) ?? `#${id}`, consumption: Math.round(c * 10) / 10 }))
            .sort((a, b) => b.consumption - a.consumption),
          totalPoints: Math.round(totalPoints * 100) / 100,
          totalCredit: Math.round(totalCredit * 100) / 100,
          totalConsumption: Math.round(totalConsumption * 10) / 10,
          avgConsumption: consumptionCount ? Math.round((totalConsumption / consumptionCount) * 10) / 10 : 0,
          consumptionCount,
        };
      }),
  };

  /** Desloca uma chave de mês `YYYY-MM` em `n` meses (positivo ou negativo). */
  return procedures;
}

/** Últimos `n` meses (YYYY-MM) até `end` inclusive (por defeito, o mês atual). */
function monthKeys(n: number, end?: string) {
  const out: string[] = [];
  const d = end ? new Date(Number(end.slice(0, 4)), Number(end.slice(5, 7)) - 1, 1) : new Date();
  d.setDate(1);
  for (let i = n - 1; i >= 0; i--) {
    const x = new Date(d.getFullYear(), d.getMonth() - i, 1);
    out.push(`${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}`);
  }
  return out;
}

/**
 * Relatório de RH. Com `month`, os funcionários contados são os que estiveram ativos nesse mês
 * (pela data de admissão e de inativação), as contratações vão até esse mês e as ausências são as desse mês.
 */
async function hrReport(month?: string) {
  const emps = await db
    .select({
      id: employees.id,
      status: employees.status,
      salary: employees.salary,
      hireDate: employees.hireDate,
      terminationDate: employees.terminationDate,
      departmentName: departments.name,
      departmentColor: departments.color,
    })
    .from(employees)
    .leftJoin(departments, eq(departments.id, employees.departmentId)).where(iberdrolaStaff);
  const active = month ? emps.filter((e) => activeInMonth(e, month)) : emps.filter((e) => e.status !== "inativo");
  const deptMap = new Map<string, { name: string; color: string; count: number; payroll: number }>();
  for (const e of active) {
    const k = e.departmentName ?? "Sem departamento";
    const d = deptMap.get(k) ?? { name: k, color: e.departmentColor ?? "#6b7280", count: 0, payroll: 0 };
    d.count++;
    d.payroll += e.salary;
    deptMap.set(k, d);
  }
  const year = new Date().getFullYear().toString();
  const abs = await db.select().from(absences).where(sql`substr(${absences.startDate},1,4) = ${year}`);
  const absMap: Record<string, number> = {};
  const absScope = month
    ? await db.select().from(absences).where(sql`substr(${absences.startDate},1,7) = ${month}`)
    : abs;
  for (const a of absScope.filter((a) => a.status === "aprovado")) absMap[a.type] = (absMap[a.type] ?? 0) + a.days;
  const keys = monthKeys(12, month);
  const hires = keys.map((k) => ({ month: k, count: emps.filter((e) => e.hireDate.startsWith(k)).length }));
  const exits = keys.map((k) => ({ month: k, count: emps.filter((e) => e.status === "inativo" && e.terminationDate?.startsWith(k)).length }));
  const today = new Date().toISOString().slice(0, 10);
  const outToday = abs.filter((a) => a.status === "aprovado" && a.startDate <= today && a.endDate >= today).length;
  const [{ openJobs }] = await db
    .select({ openJobs: sql<number>`count(*)` })
    .from(jobOpenings)
    .where(eq(jobOpenings.status, "aberta"));
  const [{ pipeline }] = await db
    .select({ pipeline: sql<number>`count(*)` })
    .from(candidates)
    .where(inArray(candidates.stage, ["candidatura", "triagem", "entrevista", "proposta"]));
  return {
    headcount: active.length,
    payroll: active.reduce((s, e) => s + e.salary, 0),
    byDepartment: [...deptMap.values()].sort((a, b) => b.count - a.count),
    absencesByType: Object.entries(absMap).map(([type, days]) => ({ type, days })),
    hires,
    exits,
    exitsInMonth: month ? (exits.find((x) => x.month === month)?.count ?? 0) : 0,
    hiresInMonth: month ? (hires.find((x) => x.month === month)?.count ?? 0) : 0,
    missingTermination: emps.filter((e) => e.status === "inativo" && !e.terminationDate).length,
    outToday,
    pendingAbsences: abs.filter((a) => a.status === "pendente").length,
    openJobs: Number(openJobs),
    pipeline: Number(pipeline),
  };
}

/* ---------- Evolução (diária, semanal, mensal) ---------- */

const MONTHS_PT = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const iso = (d: Date) => d.toISOString().slice(0, 10);
const utc = (s: string) => new Date(`${s}T00:00:00Z`);
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86400000);
const ddmm = (d: Date) => `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}`;

const COST_BUCKET = "Sem departamento";

function emptyCost() {
  return { count: 0, payroll: 0, commissions: 0, advances: 0, fleet: 0 };
}

export async function costCentersReport(month: string, opts: { d2dOnly?: boolean } = {}) {
  const d2dOnly = opts.d2dOnly === true;
  const prev = shiftMonthKey(month, -1);
  const from = `${prev}-01`;
  const to = `${month}-31`;

  const [emps, deps] = await Promise.all([
    db
      .select({
        id: employees.id,
        status: employees.status,
        salary: employees.salary,
        hireDate: employees.hireDate,
        terminationDate: employees.terminationDate,
        departmentId: employees.departmentId,
        d2dConsulting: employees.d2dConsulting,
      })
      .from(employees).where(iberdrolaStaff),
    db.select({ id: departments.id, name: departments.name, color: departments.color }).from(departments),
  ]);
  // Centro de Custos: só as pessoas com a caixa "Funcionário D2D Consulting" ligada.
  const staff = d2dOnly ? emps.filter((e) => e.d2dConsulting) : emps;
  const conta = new Set(staff.map((e) => e.id));
  const deptOf = new Map<number, number | null>(staff.map((e) => [e.id, e.departmentId ?? null]));

  const [pays, advs, entries, maint, cards, cars] = await Promise.all([
    db.select({ employeeId: payments.employeeId, month: payments.month, kind: payments.kind, amount: payments.amount }).from(payments),
    db.select({ employeeId: advances.employeeId, date: advances.date, amount: advances.amount }).from(advances),
    db
      .select({ employeeId: fuelEntries.employeeId, cardId: fuelEntries.cardId, vehicleId: fuelEntries.vehicleId, spentOn: fuelEntries.spentOn, amount: fuelEntries.amount })
      .from(fuelEntries),
    db.select({ vehicleId: vehicleMaintenance.vehicleId, scheduledOn: vehicleMaintenance.scheduledOn, doneOn: vehicleMaintenance.doneOn, cost: vehicleMaintenance.cost }).from(vehicleMaintenance),
    db.select({ id: fleetCards.id, employeeId: fleetCards.employeeId }).from(fleetCards),
    db.select({ id: vehicles.id, employeeId: vehicles.employeeId }).from(vehicles),
  ]);
  const cardOwner = new Map(cards.map((c) => [c.id, c.employeeId ?? null]));
  const carOwner = new Map(cars.map((v) => [v.id, v.employeeId ?? null]));

  /** Custo de frota de um consumo/manutencao -> id do funcionario responsavel. */
  const fleetOwner = (employeeId: number | null, cardId: number | null, vehicleId: number | null) => {
    if (employeeId != null) return employeeId;
    if (cardId != null) {
      const dono = cardOwner.get(cardId);
      if (dono != null) return dono;
    }
    if (vehicleId != null) return carOwner.get(vehicleId) ?? null;
    return null;
  };

  const buckets = new Map<string, ReturnType<typeof emptyCost> & { month: string }>();
  const key = (deptId: number | null | undefined, ym: string) => {
    const name = deps.find((d) => d.id === deptId)?.name ?? COST_BUCKET;
    return `${ym}|${name}`;
  };
  const bucket = (deptId: number | null | undefined, ym: string) => {
    const k = key(deptId, ym);
    let b = buckets.get(k);
    if (!b) {
      b = { ...emptyCost(), month: ym };
      buckets.set(k, b);
    }
    return b;
  };

  // Massa salarial: quem esteve ativo no mes (e no mes anterior, para a comparacao).
  for (const ym of [month, prev]) {
    for (const e of staff) {
      if (!activeInMonth(e, ym)) continue;
      const b = bucket(e.departmentId, ym);
      b.count += 1;
      b.payroll += e.salary ?? 0;
    }
  }

  for (const p of pays) {
    if (d2dOnly && !conta.has(p.employeeId)) continue;
    if (p.month !== month && p.month !== prev) continue;
    bucket(deptOf.get(p.employeeId), p.month).commissions += p.amount ?? 0;
  }

  for (const a of advs) {
    if (d2dOnly && !conta.has(a.employeeId)) continue;
    const ym = (a.date ?? "").slice(0, 7);
    if (ym !== month && ym !== prev) continue;
    bucket(deptOf.get(a.employeeId), ym).advances += a.amount ?? 0;
  }

  for (const f of entries) {
    if (!f.spentOn || f.spentOn < from || f.spentOn > to) continue;
    // Consumos atribuídos a quem está fora do Centro de Custos também ficam de fora.
    const donoConsumo = fleetOwner(f.employeeId ?? null, f.cardId ?? null, f.vehicleId ?? null);
    if (d2dOnly && donoConsumo != null && !conta.has(donoConsumo)) continue;
    const ym = f.spentOn.slice(0, 7);
    if (ym !== month && ym !== prev) continue;
    bucket(deptOf.get(fleetOwner(f.employeeId ?? null, f.cardId ?? null, f.vehicleId ?? null) ?? -1), ym).fleet += f.amount ?? 0;
  }

  for (const m of maint) {
    const donoViatura = carOwner.get(m.vehicleId) ?? null;
    if (d2dOnly && donoViatura != null && !conta.has(donoViatura)) continue;
    const day = m.doneOn ?? m.scheduledOn;
    if (!day || day < from || day > to) continue;
    const ym = day.slice(0, 7);
    if (ym !== month && ym !== prev) continue;
    bucket(deptOf.get(carOwner.get(m.vehicleId) ?? -1), ym).fleet += m.cost ?? 0;
  }

  const total = (b: ReturnType<typeof emptyCost>) => b.payroll + b.commissions + b.advances + b.fleet;

  const deptNames = [...new Set([...deps.map((d) => d.name), COST_BUCKET])];

  const rows = deptNames
    .map((name) => {
      const now = buckets.get(`${month}|${name}`) ?? emptyCost();
      const before = buckets.get(`${prev}|${name}`) ?? emptyCost();
      const nowTotal = total(now);
      const prevTotal = total(before);
      const color = deps.find((d) => d.name === name)?.color ?? "#6b7280";
      return {
        name,
        color,
        count: now.count,
        payroll: now.payroll,
        commissions: now.commissions,
        advances: now.advances,
        fleet: now.fleet,
        total: nowTotal,
        previous: prevTotal,
        delta: nowTotal - prevTotal,
        deltaPct: prevTotal > 0 ? (nowTotal - prevTotal) / prevTotal : null,
        isBucket: name === COST_BUCKET,
      };
    })
    // Centros sem nada no mês e sem histórico não dizem nada; o resto fica, mesmo a zero.
    .filter((r) => r.count > 0 || r.total > 0 || r.previous > 0)
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));

  const sum = (k: "count" | "payroll" | "commissions" | "advances" | "fleet" | "total" | "previous") => rows.reduce((s2, r) => s2 + r[k], 0);
  const current = sum("total");
  const previous = sum("previous");

  return {
    month,
    previousMonth: prev,
    rows,
    totals: {
      count: sum("count"),
      payroll: sum("payroll"),
      commissions: sum("commissions"),
      advances: sum("advances"),
      fleet: sum("fleet"),
      total: current,
      previous,
      delta: current - previous,
      deltaPct: previous > 0 ? (current - previous) / previous : null,
    },
  };
}

function shiftMonthKey(key: string, n: number) {
  const d = new Date(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export const reports = {
  ...createReports({ clients, sales, saleStatusHistory, salesTargets }, false),
  hr: authed.input(z.object({ month: z.string().regex(/^\d{4}-\d{2}$/).optional() }).optional()).handler(async ({ input, context }) => {
    if (context.role === "vendedor") return null;
    return hrReport(input?.month);
  }),
  costCenters: requireView("empresa")
    .input(z.object({ month: z.string().regex(/^\d{4}-\d{2}$/) }))
    .handler(async ({ input }) => costCentersReport(input.month)),
};
const { medem: _medem, ...goldReports } = createReports(goldCrmTables, true);
export { goldReports };
