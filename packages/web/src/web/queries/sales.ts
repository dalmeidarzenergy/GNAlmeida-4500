import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useGoldEnergy } from "../lib/energy-area";
import { orpc } from "../lib/api";

const useSalesApi = () => useGoldEnergy() ? orpc.gold.sales : orpc.sales;

function useInv() {
  const qc = useQueryClient();
  const salesApi = useSalesApi();
  const gold = useGoldEnergy();
  return () => {
    if (gold) {
      qc.invalidateQueries({ queryKey: orpc.gold.key() });
      return;
    }
    qc.invalidateQueries({ queryKey: salesApi.key() });
    qc.invalidateQueries({ queryKey: orpc.necessidades.key() });
    qc.invalidateQueries({ queryKey: orpc.reports.key() });
    qc.invalidateQueries({ queryKey: orpc.territories.list.key() });
  };
}

export const useClients = () => useQuery(useSalesApi().clients.list.queryOptions());
export const useOrders = () => useQuery(useSalesApi().orders.list.queryOptions());
export const useTargets = (month: string) => useQuery(useSalesApi().targets.list.queryOptions({ input: { month } }));

export function useSaveClient() {
  const salesApi = useSalesApi();
  const inv = useInv();
  const c = useMutation(salesApi.clients.create.mutationOptions({ onSuccess: inv }));
  const u = useMutation(salesApi.clients.update.mutationOptions({ onSuccess: inv }));
  return { create: c, update: u, isPending: c.isPending || u.isPending };
}
export const useRemoveClient = () => useMutation(useSalesApi().clients.remove.mutationOptions({ onSuccess: useInv() }));
export function useSaveSale() {
  const salesApi = useSalesApi();
  const inv = useInv();
  const c = useMutation(salesApi.orders.create.mutationOptions({ onSuccess: inv }));
  const u = useMutation(salesApi.orders.update.mutationOptions({ onSuccess: inv }));
  return { create: c, update: u, isPending: c.isPending || u.isPending };
}
export const useRemoveClients = () => useMutation(useSalesApi().clients.removeMany.mutationOptions({ onSuccess: useInv() }));
export const useRemoveOrders = () => useMutation(useSalesApi().orders.removeMany.mutationOptions({ onSuccess: useInv() }));
export const useRemoveOrder = () => useMutation(useSalesApi().orders.remove.mutationOptions({ onSuccess: useInv() }));
export function useSetOrderStatus() {
  const refresh = useInv();
  const salesApi = useSalesApi();
  const qc = useQueryClient();
  const key = salesApi.orders.list.queryOptions().queryKey;
  return useMutation(
    salesApi.orders.setStatus.mutationOptions({
      onMutate: async ({ id, status, energy }) => {
        await qc.cancelQueries({ queryKey: key });
        const prev = qc.getQueryData(key);
        qc.setQueryData(key, (old: any) =>
          old?.map((o: any) => (o.id !== id ? o : energy === "gas" ? { ...o, details: { ...o.details, saleStatusGas: status } } : { ...o, status })),
        );
        return { prev };
      },
      onError: (_e, _i, ctx) => qc.setQueryData(key, ctx?.prev),
      onSettled: refresh,
    }),
  );
}
export const useSetTarget = () => useMutation(useSalesApi().targets.set.mutationOptions({ onSuccess: useInv() }));
export const useSaleHistory = (id: number) => useQuery(useSalesApi().orders.history.queryOptions({ input: { id } }));
export const useSetHistoryDate = () => useMutation(useSalesApi().orders.setHistoryDate.mutationOptions({ onSuccess: useInv() }));
export function useToggleAlerts() {
  const salesApi = useSalesApi();
  const qc = useQueryClient();
  const key = salesApi.orders.list.queryOptions().queryKey;
  return useMutation(
    salesApi.orders.toggleAlerts.mutationOptions({
      onMutate: async ({ id, disabled }) => {
        await qc.cancelQueries({ queryKey: key });
        const prev = qc.getQueryData(key);
        qc.setQueryData(key, (old: any) => old?.map((o: any) => (o.id !== id ? o : { ...o, alertsDisabled: disabled })));
        return { prev };
      },
      onError: (_e, _i, ctx) => qc.setQueryData(key, ctx?.prev),
      onSettled: () => qc.invalidateQueries({ queryKey: salesApi.key() }),
    }),
  );
}
export function useSetReady() {
  const salesApi = useSalesApi();
  const qc = useQueryClient();
  const key = salesApi.orders.list.queryOptions().queryKey;
  return useMutation(
    salesApi.orders.setReady.mutationOptions({
      onMutate: async ({ id, ready }) => {
        await qc.cancelQueries({ queryKey: key });
        const prev = qc.getQueryData(key);
        qc.setQueryData(key, (old: any) => old?.map((o: any) => (o.id !== id ? o : { ...o, ready })));
        return { prev };
      },
      onError: (_e, _i, ctx) => qc.setQueryData(key, ctx?.prev),
      onSettled: () => qc.invalidateQueries({ queryKey: salesApi.key() }),
    }),
  );
}
export const useImportSales = () => useMutation(useSalesApi().orders.importMany.mutationOptions({ onSuccess: useInv() }));

/* ------------------------------------------------------------------ *
 * Clientes a ser tratados (leads)
 * ------------------------------------------------------------------ */

export const useLeads = () => useQuery(useSalesApi().leads.list.queryOptions());
export const useLead = (id: number | null) =>
  useQuery({ ...useSalesApi().leads.get.queryOptions({ input: { id: id ?? 0 } }), enabled: id != null });

function useLeadInv() {
  const qc = useQueryClient();
  const gold = useGoldEnergy();
  return () => {
    if (gold) {
      qc.invalidateQueries({ queryKey: orpc.gold.key() });
      return;
    }
    qc.invalidateQueries({ queryKey: orpc.sales.key() });
    qc.invalidateQueries({ queryKey: orpc.necessidades.key() });
    qc.invalidateQueries({ queryKey: orpc.reports.key() });
  };
}

export function useSaveLead() {
  const salesApi = useSalesApi();
  const inv = useLeadInv();
  const c = useMutation(salesApi.leads.create.mutationOptions({ onSuccess: inv }));
  const u = useMutation(salesApi.leads.update.mutationOptions({ onSuccess: inv }));
  return { create: c, update: u, isPending: c.isPending || u.isPending };
}
export const useRemoveLead = () => useMutation(useSalesApi().leads.remove.mutationOptions({ onSuccess: useLeadInv() }));
/** Avançar: a lead passa a cliente e a venda é criada. */
export const useAdvanceLead = () => useMutation(useSalesApi().leads.advance.mutationOptions({ onSuccess: useInv() }));
export function useLeadDocuments() {
  const salesApi = useSalesApi();
  const inv = useLeadInv();
  const up = useMutation(salesApi.leads.documents.upload.mutationOptions({ onSuccess: inv }));
  const rm = useMutation(salesApi.leads.documents.remove.mutationOptions({ onSuccess: inv }));
  return { upload: up, remove: rm, isPending: up.isPending };
}

/* ------------------------------------------------------------------ *
 * Reports à venda (dentro da lead)
 * ------------------------------------------------------------------ */

export const useLeadReports = (leadId: number | null) =>
  useQuery({ ...useSalesApi().leads.reports.list.queryOptions({ input: { leadId: leadId ?? 0 } }), enabled: leadId != null });
export const useAllLeadReports = () => useQuery(useSalesApi().leads.reports.all.queryOptions({ input: {} }));
export function useLeadReportsMutation() {
  const salesApi = useSalesApi();
  const inv = useLeadInv();
  const create = useMutation(salesApi.leads.reports.create.mutationOptions({ onSuccess: inv }));
  const remove = useMutation(salesApi.leads.reports.remove.mutationOptions({ onSuccess: inv }));
  return { create, remove, isPending: create.isPending };
}
