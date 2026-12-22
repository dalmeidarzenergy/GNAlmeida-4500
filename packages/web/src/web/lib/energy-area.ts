import { useLocation } from "wouter";
import { goldPath, isGoldPath } from "../../shared/navigation";

export function useGoldEnergy() {
  const [location] = useLocation();
  return isGoldPath(location);
}

const legacyPath = (path: string) => path;
export const useEnergyPath = () => useGoldEnergy() ? goldPath : legacyPath;
