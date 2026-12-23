// Main-thread side of the prover worker. Implements the `prove()` interface
// @payday/core's builders expect, so payment code is the same as the CLI's.
import type { Provers } from "@payday/core";
import type { ProveRequest, ProveResponse } from "./worker.ts";

export interface ProverInfo {
  threads: number;
  isolated: boolean;
}

export class ProverSetupFailed extends Error {}

let worker: Worker | undefined;
let info: Promise<ProverInfo> | undefined;
let nextId = 1;
const pending = new Map<number, (r: ProveResponse) => void>();
export const timings: { circuit: string; ms: number }[] = [];

function start(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  info = new Promise((resolve) => {
    worker!.addEventListener("message", (ev: MessageEvent) => {
      const d = ev.data as { ready?: boolean; threads?: number; isolated?: boolean } & Partial<ProveResponse>;
      if (d.ready) resolve({ threads: d.threads ?? 1, isolated: d.isolated ?? false });
      else if (typeof d.id === "number") {
        pending.get(d.id)?.(d as ProveResponse);
        pending.delete(d.id);
      }
    });
  });
  return worker;
}

export function proverInfo(): Promise<ProverInfo> {
  start();
  return info!;
}

function prove(circuit: "register" | "transfer", inputs: Record<string, string>) {
  const w = start();
  const id = nextId++;
  return new Promise<{ proof: Uint8Array; publicInputs: string[] }>((resolve, reject) => {
    pending.set(id, (r) => {
      if (r.ok) {
        timings.push({ circuit, ms: r.ms });
        resolve({ proof: r.proof, publicInputs: r.publicInputs });
      } else if (r.setup) {
        reject(new ProverSetupFailed(`The prover could not load its setup file from crs.aztec.network (${r.error}). Check your connection or whether something blocks that site, then try again.`));
      } else reject(new Error(r.error));
    });
    w.postMessage({ id, circuit, inputs } satisfies ProveRequest);
  });
}

/** Provers for @payday/core's buildRegistration and buildPayment. */
export const workerProvers: Provers = {
  register: { prove: (i: Record<string, string>) => prove("register", i) } as unknown as Provers["register"],
  transfer: { prove: (i: Record<string, string>) => prove("transfer", i) } as unknown as Provers["transfer"],
};
