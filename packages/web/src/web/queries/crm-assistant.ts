import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { client, orpc } from "../lib/api";

export const useCrmAppearance = (enabled = true) => useQuery(orpc.crmAssistant.appearance.queryOptions({ staleTime: 30_000, retry: false, enabled }));
export const useCrmChat = () => useMutation(orpc.crmAssistant.chat.mutationOptions());
// Evita que o cache de mutações conserve os bytes dos ficheiros após o pedido.
export const analyzeCrmFiles = client.crmAssistant.attachments;

export function useDashboardChanges() {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: orpc.crmAssistant.appearance.key() });
  return {
    apply: useMutation(orpc.crmAssistant.apply.mutationOptions({ onSuccess: refresh })),
    undo: useMutation(orpc.crmAssistant.undo.mutationOptions({ onSuccess: refresh })),
  };
}
