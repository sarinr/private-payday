// Node-only helpers: load the compiled OpenZeppelin circuits from the SDK.
import { CircuitProver } from "stellar-confidential-token-sdk";
import { loadCircuit } from "stellar-confidential-token-sdk/proving/artifacts";
import type { Provers } from "./payment.ts";

/** Provers for the register, transfer and withdraw circuits, loaded from the SDK's compiled circuits (Node only). */
export function nodeProvers(): Provers {
  return {
    register: new CircuitProver(loadCircuit("register")),
    transfer: new CircuitProver(loadCircuit("transfer")),
    withdraw: new CircuitProver(loadCircuit("withdraw")),
  };
}

/** Frees the provers' wasm backends. */
export async function destroyProvers(p: Provers): Promise<void> {
  await p.register.destroy();
  await p.transfer.destroy();
  await p.withdraw?.destroy();
}
