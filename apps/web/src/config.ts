// Everything the static app needs comes from the repository: the deployment,
// the saved copies of demo runs (check 6 fallback) and the "Try to cheat" data.
import type { Deployment, SavedRun } from "@payday/core";
import deployment from "../../../deployments/testnet-demo.json";
import cheat from "../../../deployments/testnet-demo.cheat.json";
import circle from "../../../deployments/testnet-circle.json";

export const DEPLOYMENT = deployment as unknown as Deployment & { official_run: { vault: string; period: number } };
export const OFFICIAL = DEPLOYMENT.official_run;
/** The Circle testnet USDC deployment and its two-month run. */
export const CIRCLE = circle as unknown as Deployment & { runs: { vault: string; periods: number[] } };
/** Known deployments, the default first. Verification picks one by asking each factory. */
export const DEPLOYMENTS: Deployment[] = [DEPLOYMENT, CIRCLE];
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
export const RPC_URL = DEPLOYMENT.network.rpc;
export const FRIENDBOT_URL = "https://friendbot.stellar.org";
export const EXPLORER = "https://stellar.expert/explorer/testnet";

const saved = import.meta.glob("../../../deployments/runs/*.json", { eager: true, import: "default" }) as Record<string, SavedRun>;
export function savedRun(vault: string, period: number): SavedRun | undefined {
  return Object.values(saved).find((s) => s.vault === vault && s.period === period);
}

export const txLink = (hash: string) => `${EXPLORER}/tx/${hash}`;
export const contractLink = (id: string) => `${EXPLORER}/contract/${id}`;
export const accountLink = (id: string) => `${EXPLORER}/account/${id}`;
