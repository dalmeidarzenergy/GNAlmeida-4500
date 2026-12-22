import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { orpc } from "../lib/api";
import type { CommercialBrand } from "../../shared/commercial-areas";

const api = orpc.commercialAreas;
export const useCommercialClients = (brand: CommercialBrand, page: number, search: string) => useQuery(api.clients.list.queryOptions({ input: { brand, page, search } }));
export const useCommercialPeople = (brand: CommercialBrand, tab: "clientes" | "vendas" | "filtragem", enabled: boolean) => useQuery(api.employees.queryOptions({ input: { brand, tab }, enabled }));
export const useCommercialOptions = (brand: CommercialBrand, search: string, selected: string, enabled: boolean) => useQuery(api.clientOptions.queryOptions({ input: { brand, search, selected: selected || undefined }, enabled }));
export type SalesFilter = { from?: string; to?: string; sellerId?: number; product?: string; status?: "Em análise" | "Ativa" | "Cancelada" };
export const useCommercialSales = (brand: CommercialBrand, filtered: boolean, page: number, filters: SalesFilter) => useQuery((filtered ? api.filter : api.sales.list).queryOptions({ input: { brand, page, ...filters } }));
export const useCommercialSummary = (brand: CommercialBrand, tab: "painel" | "relatorios" | "evolucao" | "comparativo", month: string) => useQuery(api.summary.queryOptions({ input: { brand, tab, month }, enabled: /^(19\d{2}|20\d{2})-(0[1-9]|1[0-2])$/.test(month) }));
export function useSaveCommercialClient() {
  const cache = useQueryClient();
  return useMutation(api.clients.save.mutationOptions({ onSuccess: () => cache.invalidateQueries({ queryKey: api.key() }) }));
}
export function useSaveCommercialSale() {
  const cache = useQueryClient();
  return useMutation(api.sales.save.mutationOptions({ onSuccess: () => cache.invalidateQueries({ queryKey: api.key() }) }));
}
