import { describe, expect, test } from "bun:test";
import { defaultsForRole, effectivePermissions, ROLE_KEYS } from "../../src/api/permissions";
import { lossTransition, summarizeNeedsActivity } from "../../src/api/shared/necessidades-activity";
import { calculateNeeds, filterNeedsActivity, initialMonth, isDate, nationalHolidays } from "../../src/web/lib/necessidades";

const emptyActivity = { daily: {}, sellers: [] };
const december = (reference: string, entered = 0) => calculateNeeds("2026-12", { ...initialMonth(), reference }, {
  sellers: [{ id: "test", name: "", target: 120, net: 0 }],
  daily: { "2026-12-02": { entered, cancelled: 0, lost: 0 } },
}, "2026-12-03");

describe("Necessidades", () => {
  test("proporção inicial e desvio em curso não distribuído", () => {
    const run = december("2026-12-03");
    expect(run.month.workdays).toBe(20);
    expect(run.month.days).toBe(19);
    expect(run.month.daily).toBe(7);
    expect(run.weeks.map(({ workdays }) => workdays)).toEqual([3, 4, 5, 4, 4]);
    expect(run.weeks.map(({ goal }) => goal)).toEqual([18, 24, 30, 24, 24]);
    expect(december("2026-12-03", 12).weeks.map(({ goal }) => goal)).toEqual([18, 24, 30, 24, 24]);
  });
  test("redistribui atraso e excesso de semanas terminadas como no PDF", () => {
    expect(december("2026-12-07", 12).weeks.map(({ goal }) => goal)).toEqual([18, 25, 32, 26, 25]);
    expect(december("2026-12-07", 30).weeks.map(({ goal }) => goal)).toEqual([18, 21, 27, 21, 21]);
    expect(december("2026-12-06", 12).weeks[0]).toMatchObject({ finished: false, remaining: 0, daily: null });
  });
  test("seis semanas truncadas; mês anterior e futuro; datas civis", () => {
    const future = calculateNeeds("2026-08", initialMonth(), emptyActivity, "2026-07-31");
    expect(future.weeks).toHaveLength(6);
    expect(future.weeks[0]).toMatchObject({ start: "2026-08-01", end: "2026-08-02", workdays: 0 });
    expect(future.weeks[5]).toMatchObject({ start: "2026-08-31", end: "2026-08-31", remaining: 1 });
    expect(future.month.days).toBe(future.month.workdays);
    expect(calculateNeeds("2026-08", initialMonth(), emptyActivity, "2026-09-01").month).toMatchObject({ days: 0, daily: null, attained: null });
    expect(isDate("2026-02-29")).toBe(false);
    expect(isDate("2028-02-29")).toBe(true);
  });
  test("inclui o próprio dia útil e exclui feriados e fins de semana", () => {
    expect(nationalHolidays(2026)).toContain("2026-04-03");
    expect(nationalHolidays(2026)).toContain("2026-06-04");
    const state = { ...initialMonth(), extraHolidays: ["2026-12-03", "2026-12-03", "2026-12-08"] };
    expect(calculateNeeds("2026-12", state, emptyActivity, "2026-12-03").month).toMatchObject({ workdays: 19, days: 18 });
    expect(calculateNeeds("2026-12", initialMonth(), emptyActivity, "2026-12-05").weeks[0].remaining).toBe(0);
    expect(calculateNeeds("2026-12", initialMonth(), emptyActivity, "2026-12-31").weeks.at(-1)).toMatchObject({ finished: false, remaining: 1 });
    expect(calculateNeeds("2026-12", initialMonth(), emptyActivity, "2026-12-31").month.days).toBe(1);
  });
  test("soma as vendas e transições pelas respetivas datas, mantendo os totais por comercial", () => {
    const activity = summarizeNeedsActivity([{ id: 1, name: "A", target: 10 }], new Map([[1, "A"], [2, "B"]]), [
      { date: "2026-12-02", sellerId: 1 }, { date: "2026-12-03", sellerId: null },
    ], [
      { date: "2026-12-07", sellerId: 1, status: "Anulado", previous: "Em Fornecimento" },
      { date: "2026-12-07", sellerId: 2, status: "Pedido de Baixa", previous: "Em Fornecimento" },
      { date: "2026-12-14", sellerId: 2, status: "Baixa", previous: "Pedido de Baixa" },
    ]);
    const run = calculateNeeds("2026-12", initialMonth(), activity, "2026-12-07");
    expect(run.totals).toEqual({ entered: 2, cancelled: 1, lost: 1, net: 0 });
    expect(run.weeks[0]).toMatchObject({ entered: 2, net: 2 });
    expect(run.weeks[1]).toMatchObject({ cancelled: 1, lost: 1, net: -2 });
    expect(run.weeks[2]).toMatchObject({ lost: 0 });
    expect(run.sellers).toMatchObject([{ name: "A", target: 10, net: 0 }, { name: "Sem comercial atribuído", target: 0, net: 1 }, { name: "B", target: 0, net: -1 }]);
    expect(run.difference).toBe(0);
    expect(lossTransition("Baixa", null)).toBe("lost");
    expect(lossTransition("Anulado", "Anulado")).toBeNull();
  });
  test("filtra metas, entradas e baixas pelo ID, mesmo com nomes iguais ou sem vendas", () => {
    const activity = summarizeNeedsActivity([
      { id: 1, name: "Ana", target: 10 }, { id: 2, name: "Ana", target: 20 }, { id: 3, name: "Rui", target: 5 },
    ], new Map(), [
      { date: "2026-12-02", sellerId: 1 }, { date: "2026-12-02", sellerId: 2 },
    ], [
      { date: "2026-12-07", sellerId: 2, status: "Pedido de Baixa", previous: "Em Fornecimento" },
      { date: "2026-12-09", sellerId: 2, status: "Baixa", previous: "Pedido de Baixa" },
    ]);
    const run = (index?: number) => calculateNeeds("2026-12", initialMonth(), filterNeedsActivity(activity, index === undefined ? undefined : activity.sellers[index]), "2026-12-07");
    expect(run().month).toMatchObject({ target: 35, net: 1 });
    expect(run(1).month).toMatchObject({ target: 20, net: 0 });
    expect(run(1).weeks[1]).toMatchObject({ lost: 1 });
    expect(run(1).sellers.map(({ id }) => id)).toEqual(["2"]);
    expect(run(1).difference).toBe(0);
    expect(run(2).month).toMatchObject({ target: 5, net: 0 });
  });
  test("permissões próprias e mesmos valores iniciais do Plano Mensal", () => {
    for (const role of ROLE_KEYS) {
      const defaults = defaultsForRole(role);
      expect(defaults.necessidades).toEqual(defaults["plano-mensal"]);
    }
    const overrides = defaultsForRole("admin");
    overrides.necessidades.readOnly = true;
    expect(effectivePermissions("admin", overrides).necessidades).toMatchObject({ view: true, edit: false });
    expect(effectivePermissions("admin", overrides)["plano-mensal"].edit).toBe(true);
  });
});
