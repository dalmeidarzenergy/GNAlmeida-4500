import type { calculateNeeds } from "./necessidades";

export type NeedsResult = ReturnType<typeof calculateNeeds>;
const integer = new Intl.NumberFormat("pt-PT");
export const decimal = new Intl.NumberFormat("pt-PT", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const percent = new Intl.NumberFormat("pt-PT", { style: "percent", maximumFractionDigits: 1 });
export const show = (value: number | null, fmt = integer) => value === null ? "–" : fmt.format(value === 0 ? 0 : value);
export const dayMonth = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}`;
export const fullDate = (date: string) => `${dayMonth(date)}/${date.slice(0, 4)}`;
export const weekHeaders = ["Semana", "Início", "Fim", "Dias úteis", "Inseridas", "Anulados", "Baixas", "Ao dia", "Acumulado", "Objetivo", "Desvio", "Dias em falta", "Necessidade diária", "% atingido"];
export const sellerHeaders = ["Objetivo", "Ao dia", "Desvio", "Dias em falta", "Necessidade diária", "% atingido"];

export function monthStats({ month, totals }: NeedsResult) {
  return [
    ["Objetivo", show(month.target)], ["Ao dia", show(month.net)], ["Desvio", show(month.gap)], ["% atingido", show(month.attained, percent)],
    ["Dias úteis", show(month.workdays)], ["Dias em falta", show(month.days)], ["Baixas", show(totals.lost)], ["Anulados", show(totals.cancelled)],
  ];
}
