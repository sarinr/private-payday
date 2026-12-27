// Everything the static app needs comes from the repository: the deployments,
// the saved copies of official runs (check 6 fallback) and the "Try to underpay" data.
import type { Deployment, SavedRun } from "@payday/core";
import current from "../../../deployments/testnet-demo-v02.json";
import currentCircle from "../../../deployments/testnet-circle-v02.json";
import cheat from "../../../deployments/testnet-demo-v02.cheat.json";
import earlier from "../../../deployments/testnet-demo.json";
import earlierCircle from "../../../deployments/testnet-circle.json";

type WithRun = Deployment & { official_run: { vault: string; period: number } };
/** The deployment new payrolls are created in (test dollars), with the official run. */
export const NEW = current as unknown as WithRun;
/** The Circle testnet USDC deployment. */
export const NEW_CIRCLE = currentCircle as unknown as Deployment;
export const OFFICIAL = NEW.official_run;

/** Every deployment a check link may name, the current ones first; the earlier ones keep old links working. */
export const DEPLOYMENTS: Deployment[] = [NEW, NEW_CIRCLE, earlier as unknown as Deployment, earlierCircle as unknown as Deployment];
export const CHEAT = cheat as unknown as {
  vault: string;
  period: number;
  agreement_id: number;
  worker: string;
  transfer_data_base64: string;
  delta_hex: string;
  soroban_data_base64: string;
  expected_contract_error: number;
  probe_fee_at_save?: string;
};
export const RPC_URL = NEW.network.rpc;
export const FRIENDBOT_URL = "https://friendbot.stellar.org";
export const EXPLORER = "https://stellar.expert/explorer/testnet";

const saved = import.meta.glob("../../../deployments/runs/*.json", { eager: true, import: "default" }) as Record<string, SavedRun>;
export function savedRun(vault: string, period: number): SavedRun | undefined {
  return Object.values(saved).find((s) => s.vault === vault && s.period === period);
}

export const txLink = (hash: string) => `${EXPLORER}/tx/${hash}`;
export const contractLink = (id: string) => `${EXPLORER}/contract/${id}`;
export const accountLink = (id: string) => `${EXPLORER}/account/${id}`;
