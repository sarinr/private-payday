// The saved copies of official runs (check 6 falls back to them when RPC has dropped the events).
import type { SavedRun } from "@payday/core";

const saved = import.meta.glob("../../../../deployments/runs/*.json", { eager: true, import: "default" }) as Record<string, SavedRun>;
export function savedRun(vault: string, period: number): SavedRun | undefined {
  return Object.values(saved).find((s) => s.vault === vault && s.period === period);
}
