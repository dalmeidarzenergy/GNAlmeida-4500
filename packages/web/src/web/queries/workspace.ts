import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { DEFAULT_WORKSPACE } from "../../api/shared/workspace-config";
import { orpc } from "../lib/api";

export const useWorkspace = () => useQuery(orpc.workspace.get.queryOptions({ staleTime: 60_000 }));
export const useWorkspaceConfig = () => useWorkspace().data?.config ?? DEFAULT_WORKSPACE;
export function useSaveWorkspace() {
  const qc = useQueryClient();
  return useMutation(orpc.workspace.save.mutationOptions({
    onSuccess: (data) => {
      qc.setQueryData(orpc.workspace.get.queryOptions().queryKey, data);
      void qc.invalidateQueries({ queryKey: orpc.sales.orders.supplierPanel.key() });
      void qc.invalidateQueries({ queryKey: orpc.reports.dashboard.key() });
    },
  }));
}
