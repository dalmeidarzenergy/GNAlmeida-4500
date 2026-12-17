const DAY = 86_400_000;
const lisbonDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Lisbon", year: "numeric", month: "2-digit", day: "2-digit" });
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const timestamp = (s: string) => Date.parse(`${s}T00:00:00Z`);
export const todayInLisbon = () => lisbonDate.format(new Date());
export const isMonth = (s: string) => /^(?:19\d{2}|[2-8]\d{3}|9\d{3})-(?:0[1-9]|1[0-2])$/.test(s);
export const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && isMonth(s.slice(0, 7)) && Number.isFinite(timestamp(s)) && iso(timestamp(s)) === s;

export type WeekSales = { entered: number; cancelled: number; lost: number };
export type Salesperson = { id: string; name: string; target: number; net: number };
export type CalendarSettings = { reference: string; nationalHolidays: boolean; extraHolidays: string[] };
export type NeedsActivity = { daily: Record<string, WeekSales>; sellers: Salesperson[] };
export const initialMonth = (): CalendarSettings => ({ reference: "", nationalHolidays: true, extraHolidays: [] });
const zeroWeek: WeekSales = { entered: 0, cancelled: 0, lost: 0 };

// Páscoa gregoriana (Meeus/Jones/Butcher), calculada em UTC para evitar desvios de hora legal.
function easter(year: number) {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const l = (32 + 2 * e + 2 * Math.floor(c / 4) - h - c % 4) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return Date.UTC(year, Math.floor(n / 31) - 1, n % 31 + 1);
}

export function nationalHolidays(year: number) {
  const fixed = ["01-01", "04-25", "05-01", "06-10", "08-15", "10-05", "11-01", "12-01", "12-08", "12-25"];
  const sunday = easter(year);
  return [...fixed.map((d) => `${year}-${d}`), iso(sunday - 2 * DAY), iso(sunday + 60 * DAY)];
}

const netOf = (s: WeekSales) => s.entered - s.cancelled - s.lost;
const ratio = (n: number, d: number) => d > 0 ? n / d : null;
const dailyNeed = (n: number, d: number) => d > 0 ? Math.max(0, Math.ceil(n / d)) : null;
const summary = (target: number, net: number, days: number) => ({ target, net, gap: target - net, days, daily: ratio(target - net, days), attained: ratio(net, target) });

export function filterNeedsActivity(activity: NeedsActivity & { dailyBySeller: Record<string, NeedsActivity["daily"]> }, seller: Salesperson | undefined): NeedsActivity {
  return seller ? { daily: activity.dailyBySeller[seller.id] ?? {}, sellers: [seller] } : activity;
}

export function calculateNeeds(month: string, inputs: CalendarSettings, activity: NeedsActivity, today: string) {
  const first = timestamp(`${month}-01`);
  const start = new Date(first);
  const last = Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0);
  const reference = timestamp(inputs.reference || today);
  const holidays = new Set([...inputs.extraHolidays, ...(inputs.nationalHolidays ? nationalHolidays(start.getUTCFullYear()) : [])]);
  function workdays(from: number, to: number) {
    let total = 0;
    for (let t = from; t <= to; t += DAY) {
      const weekday = new Date(t).getUTCDay();
      if (weekday !== 0 && weekday !== 6 && !holidays.has(iso(t))) total++;
    }
    return total;
  }
  const calendar = [];
  for (let t = first; t <= last;) {
    const weekday = new Date(t).getUTCDay();
    const end = Math.min(last, t + ((7 - weekday) % 7) * DAY);
    calendar.push({ start: iso(t), end: iso(end), finished: end < reference, workdays: workdays(t, end), remaining: workdays(Math.max(t, reference), end) });
    t = end + DAY;
  }
  const target = activity.sellers.reduce((sum, s) => sum + s.target, 0);
  const workdaysMonth = calendar.reduce((sum, week) => sum + week.workdays, 0);
  const remaining = calendar.reduce((sum, week) => sum + week.remaining, 0);
  let calendarBudget = workdaysMonth;
  let credited = 0;
  let accumulated = 0;
  const totals = { ...zeroWeek, net: 0 };
  const weeks = calendar.map((week) => {
    const sales = { ...zeroWeek };
    for (let t = timestamp(week.start); t <= timestamp(week.end); t += DAY) {
      const day = activity.daily[iso(t)];
      if (!day) continue;
      sales.entered += day.entered;
      sales.cancelled += day.cancelled;
      sales.lost += day.lost;
    }
    const net = netOf(sales);
    // Usar os dias completos no rateio: passar um dia não muda o objetivo da semana.
    const goal = calendarBudget ? Math.round(Math.max(0, target - credited) * week.workdays / calendarBudget) : 0;
    calendarBudget -= week.workdays;
    credited += week.finished ? net : Math.max(net, goal);
    accumulated += net;
    totals.entered += sales.entered;
    totals.cancelled += sales.cancelled;
    totals.lost += sales.lost;
    const gap = goal - net;
    return { ...week, ...sales, net, accumulated, goal, gap, daily: dailyNeed(gap, week.remaining), attained: ratio(net, goal) };
  });
  totals.net = accumulated;
  const sellers = activity.sellers.map((s) => ({ ...s, ...summary(s.target, s.net, remaining) }));
  const team = summary(target, sellers.reduce((sum, s) => sum + s.net, 0), remaining);
  return {
    weeks, sellers, team, totals, difference: team.net - totals.net,
    month: { ...summary(target, totals.net, remaining), workdays: workdaysMonth, daily: dailyNeed(target - totals.net, remaining) },
  };
}
