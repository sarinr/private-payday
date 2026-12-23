// Shared constants and helpers for the testnet scripts.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Deployment } from "@payday/core";

export const ROOT = new URL("../..", import.meta.url).pathname;

export const NETWORK = {
  rpc: process.env.RPC_URL ?? "https://soroban-testnet.stellar.org",
  friendbot: process.env.FRIENDBOT_URL ?? "https://friendbot.stellar.org",
  explorer: "https://stellar.expert/explorer/testnet",
};

export const link = (hash: string) => `${NETWORK.explorer}/tx/${hash}`;

// OpenZeppelin stellar-contracts v0.8.0 (ddc327e), packages/confidential/circuits/vks.
export const VK_SHA256: Record<string, string> = {
  register: "f994f89b761fac6905926971ab43a60928e39449dbabe934c32d3e13540c3f51",
  withdraw: "9af904154ad8a92861cb2064e499d777ef571a3144636f549263fe8f5a28af74",
  transfer: "cd77164631a37072d9ef85413b63f12dbaf7720a7c9069afc07277b02932b963",
  set_spender: "8e5fc7db817e6ba1a536f9b1f98bc75e64ce14e35f636d7f05ca22ed7a8fd656",
  spender_transfer: "c979e925ba265e207dd0de919dc29577e270bf7f75340a487e0d1b6396394ddc",
  clawback: "665eb9cf680c89228084647b0d601183f44678c259ed400bd08226024310560b",
};

export const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

/** Reads deployments/wasm/<name>.wasm and checks it against SHA256SUMS. */
export function committedWasm(name: string): { bytes: Buffer; hash: string } {
  const dir = join(ROOT, "deployments/wasm");
  const sums = Object.fromEntries(
    readFileSync(join(dir, "SHA256SUMS"), "utf8").trim().split("\n").map((l) => {
      const [h, f] = l.split(/\s+/);
      return [f!, h!];
    }),
  );
  const bytes = readFileSync(join(dir, `${name}.wasm`));
  const hash = sha256(bytes);
  if (sums[`${name}.wasm`] !== hash) throw new Error(`${name}.wasm: sha256 ${hash} != SHA256SUMS ${sums[`${name}.wasm`]}`);
  return { bytes, hash };
}

/** The deployment to use: PAYDAY_DEPLOYMENT (a path) overrides deployments/<profile>.json. */
export function deploymentPath(profile = "testnet-demo"): string {
  return process.env.PAYDAY_DEPLOYMENT ?? join(ROOT, `deployments/${profile}.json`);
}

export function loadDeployment(profile = "testnet-demo"): Deployment {
  return JSON.parse(readFileSync(deploymentPath(profile), "utf8")) as Deployment;
}

export async function friendbotFund(address: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    const r = await fetch(`${NETWORK.friendbot}?addr=${address}`);
    if (r.ok) return;
    if (attempt >= 4) throw new Error(`friendbot ${r.status}: ${(await r.text()).slice(0, 200)}`);
    await new Promise((res) => setTimeout(res, 2000 * attempt));
  }
}
