import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { orpc } from "../lib/api";

function listOptions(employeeId: number) {
  return orpc.employeeDocuments.list.queryOptions({ input: { employeeId }, retry: false, gcTime: 0 });
}

export const useEmployeeDocuments = (employeeId: number) => useQuery(listOptions(employeeId));

export function useUploadEmployeeDocument(employeeId: number) {
  const qc = useQueryClient();
  return useMutation(orpc.employeeDocuments.upload.mutationOptions({
    gcTime: 0,
    onSuccess: () => qc.invalidateQueries({ queryKey: listOptions(employeeId).queryKey }),
  }));
}
