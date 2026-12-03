import { z } from "zod";
import { initialMonth, isDate, isMonth, type CalendarSettings } from "./necessidades";

const date = z.string().refine(isDate);
const month = z.string().refine(isMonth);
// Ao ler a versão anterior, o schema conserva apenas os parâmetros de calendário.
const entry = z.object({ reference: z.union([date, z.literal("")]), nationalHolidays: z.boolean(), extraHolidays: z.array(date) });
const store = z.object({ selected: month, months: z.record(month, entry) });

export type NeedsStore = { selected: string; months: Record<string, CalendarSettings> };

export function loadNeeds(key: string, selected: string): { data: NeedsStore; failed: boolean } {
  const fallback = { selected, months: { [selected]: initialMonth() } };
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return { data: fallback, failed: false };
    const parsed = store.safeParse(JSON.parse(raw));
    if (parsed.success && parsed.data.months[parsed.data.selected]) return { data: parsed.data, failed: false };
  } catch { /* Continua a calcular sem armazenamento. */ }
  return { data: fallback, failed: true };
}
