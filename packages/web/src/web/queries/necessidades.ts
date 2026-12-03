import { useQuery } from "@tanstack/react-query";
import { orpc } from "../lib/api";

export const useNeedsMonth = (month: string, viewerId: string, enabled: boolean) => useQuery(orpc.necessidades.month.queryOptions({
  input: { month },
  queryKey: [...orpc.necessidades.month.key(), viewerId, month],
  enabled,
  refetchOnMount: "always",
  refetchInterval: 60_000,
  retry: false,
}));
