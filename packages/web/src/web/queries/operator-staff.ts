import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ExternalOperator } from "../../shared/operators";
import { orpc } from "../lib/api";
import { useGoldEnergy } from "../lib/energy-area";
import { useEmployeeOptions } from "./hr";

export const useOperatorStaff = (operator: ExternalOperator) => useQuery(orpc.operatorStaff.list.queryOptions({ input: { operator } }));
export const useOperatorAccount = (userId: string) => useQuery(orpc.operatorStaff.account.queryOptions({ input: { userId } }));
const useGoldOptions = (enabled: boolean) => useQuery(orpc.operatorStaff.goldOptions.queryOptions({ enabled }));
export const useGoldEmployeeId = (enabled: boolean) => useGoldOptions(enabled).data?.selfId;
export function useEnergyStaff() {
  const gold = useGoldEnergy();
  const legacy = useEmployeeOptions(!gold);
  const operator = useGoldOptions(gold);
  return gold ? { ...operator, data: operator.data?.options } : legacy;
}
function useInvalidateOperatorStaff() {
  const qc = useQueryClient();
  return () => Promise.all([
    qc.invalidateQueries({ queryKey: orpc.operatorStaff.key() }),
    qc.invalidateQueries({ queryKey: orpc.gold.key() }),
    qc.invalidateQueries({ queryKey: orpc.commercialAreas.key() }),
  ]);
}
export const useSaveOperatorStaff = () => useMutation(orpc.operatorStaff.save.mutationOptions({ onSuccess: useInvalidateOperatorStaff() }));
export const useLinkOperatorStaff = () => useMutation(orpc.operatorStaff.link.mutationOptions({ onSuccess: useInvalidateOperatorStaff() }));
