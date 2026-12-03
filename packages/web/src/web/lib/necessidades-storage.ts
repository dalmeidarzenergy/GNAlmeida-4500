import { z } from "zod";
import { initialMonth, isDate, isMonth, type MonthInputs } from "./necessidades";

export const maxSales = 999_999_999;
const signedCount = z.number().int().min(-maxSales).max(maxSales);
const count = signedCount.nonnegative();
const date = z.string().refine(isDate);
const month = z.string().refine(isMonth);
const seller = z.object({ id: z.string().uuid(), name: z.string().max(120), target: count, net: signedCount });
const week = z.object({ entered: count, cancelled: count, lost: count });
const entry = z.object({ reference: z.union([date, z.literal("")]), manualDays: count.nullable(), nationalHolidays: z.boolean(), extraHolidays: z.array(date), weekly: z.record(date, week), sellers: z.array(seller) });
const store = z.object({ selected: month, months: z.record(month, entry) });

export type NeedsStore = { selected: string; months: Record<string, MonthInputs> };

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
