import { describe, expect, test } from "bun:test";
import { defaultsForRole, effectivePermissions, ROLE_KEYS } from "../../src/api/permissions";
import { calculateNeeds, initialMonth, isDate, nationalHolidays } from "../../src/web/lib/necessidades";

const december = (date: string, entered = 0) => calculateNeeds("2026-12", {
  ...initialMonth(), reference: date, sellers: [{ id: "test", name: "", target: 120, net: 0 }],
  weekly: { "2026-12-01": { entered, cancelled: 0, lost: 0 } },
}, "2026-12-03");

describe("Necessidades", () => {
  test("proporção inicial e desvio em curso não distribuído", () => {
    const run = december("2026-12-03");
    expect(run.month.workdays).toBe(20);
    expect(run.month.days).toBe(18);
    expect(run.month.daily).toBe(7);
    expect(run.weeks.map(({ workdays }) => workdays)).toEqual([3, 4, 5, 4, 4]);
    expect(run.weeks.map(({ goal }) => goal)).toEqual([18, 24, 30, 24, 24]);
    expect(december("2026-12-03", 12).weeks.map(({ goal }) => goal)).toEqual([18, 24, 30, 24, 24]);
  });
  test("redistribui atraso e excesso de semanas terminadas como no PDF", () => {
    expect(december("2026-12-07", 12).weeks.map(({ goal }) => goal)).toEqual([18, 25, 32, 26, 25]);
    expect(december("2026-12-07", 30).weeks.map(({ goal }) => goal)).toEqual([18, 21, 27, 21, 21]);
    expect(december("2026-12-06", 12).weeks[0]).toMatchObject({ finished: true, remaining: 0, daily: null });
  });
  test("seis semanas truncadas; mês anterior e futuro; datas civis", () => {
    const future = calculateNeeds("2026-08", initialMonth(), "2026-07-31");
    expect(future.weeks).toHaveLength(6);
    expect(future.weeks[0]).toMatchObject({ start: "2026-08-01", end: "2026-08-02", workdays: 0 });
    expect(future.weeks[5]).toMatchObject({ start: "2026-08-31", end: "2026-08-31", remaining: 1 });
    expect(future.month.days).toBe(future.month.workdays);
    expect(calculateNeeds("2026-08", initialMonth(), "2026-09-01").month).toMatchObject({ days: 0, daily: null, attained: null });
    expect(isDate("2026-02-29")).toBe(false);
    expect(isDate("2028-02-29")).toBe(true);
  });
  test("feriados móveis, adicionais, duplicados, e dias manuais incluindo zero", () => {
    expect(nationalHolidays(2026)).toContain("2026-04-03");
    expect(nationalHolidays(2026)).toContain("2026-06-04");
    const state = { ...initialMonth(), extraHolidays: ["2026-12-02", "2026-12-02", "2026-12-08"], manualDays: 0 };
    const run = calculateNeeds("2026-12", state, "2026-12-03");
    expect(run.month).toMatchObject({ workdays: 19, days: 0, daily: null });
    expect(run.weeks[0].remaining).toBe(1);
    expect(run.team.daily).toBeNull();
    expect(calculateNeeds("2026-12", { ...state, nationalHolidays: false, manualDays: 4 }, "2026-12-03").month).toMatchObject({ workdays: 21, days: 4 });
  });
  test("totais, perdas líquidas, comparação e valores negativos por comercial", () => {
    const plan = { ...initialMonth(), manualDays: 4, weekly: { "2026-12-01": { entered: 20, cancelled: 2, lost: 3 } }, sellers: [{ id: "a", name: "A", target: 10, net: 17 }] };
    const run = calculateNeeds("2026-12", plan, "2026-12-03");
    expect(run.totals).toEqual({ entered: 20, cancelled: 2, lost: 3, net: 15 });
    expect(run.month).toMatchObject({ net: 15, gap: -5, daily: 0, attained: 1.5 });
    expect(run.team).toMatchObject({ net: 17, daily: -1.75 });
    expect(run.difference).toBe(2);
    expect(calculateNeeds("2026-12", { ...plan, weekly: { "2026-12-01": { entered: 1, cancelled: 2, lost: 3 } } }, "2026-12-03").month.net).toBe(-4);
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
