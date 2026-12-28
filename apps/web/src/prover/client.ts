// Main-thread side of the prover worker. Implements the `prove()` interface
// @payday/core's builders expect, so payment code is the same as the CLI's.
import type { Provers } from "@payday/core";
import type { ProveRequest, ProveResponse } from "./worker.ts";

export interface ProverInfo {
  threads: number;
  isolated: boolean;
}

export class ProverSetupFailed extends Error {}

/** A proof takes seconds (the first also loads the setup file): a worker silent this long is stuck and is replaced. */
const PROOF_TIMEOUT_MS = 90_000;

interface Job {
  circuit: ProveRequest["circuit"];
  inputs: Record<string, string>;
  tries: number;
  timer?: ReturnType<typeof setTimeout>;
  settle: (r: ProveResponse) => void;
  fail: (e: Error) => void;
}

let worker: Worker | undefined;
let info: Promise<ProverInfo> | undefined;
let nextId = 1;
const pending = new Map<number, Job>();
export const timings: { circuit: string; ms: number }[] = [];

function start(): Worker {
  if (worker) return worker;
  const w = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  worker = w;
  info = new Promise((resolve) => {
    w.addEventListener("message", (ev: MessageEvent) => {
      const d = ev.data as { ready?: boolean; threads?: number; isolated?: boolean } & Partial<ProveResponse>;
      if (d.ready) resolve({ threads: d.threads ?? 1, isolated: d.isolated ?? false });
      else if (typeof d.id === "number") {
        const job = pending.get(d.id);
        pending.delete(d.id);
        if (job) {
          clearTimeout(job.timer);
          job.settle(d as ProveResponse);
        }
      }
    });
  });
  w.addEventListener("error", (ev) => {
    ev.preventDefault();
    if (worker === w) restart(ev.message || "uncaught error");
  });
  return w;
}

/**
 * A wasm trap in the worker leaves its proof unanswered for good. Ends that
 * worker, starts a fresh one and sends each unanswered proof once more.
 */
function restart(reason: string) {
  console.warn(`prover worker restarted: ${reason}`);
  worker?.terminate();
  worker = undefined;
  const jobs = [...pending.values()];
  pending.clear();
  for (const job of jobs) {
    clearTimeout(job.timer);
    if (job.tries < 2) send(job);
    else job.fail(new Error(`The prover in this page stopped (${reason}). Reload the page and try again.`));
  }
}

function send(job: Job) {
  const w = start();
  const id = nextId++;
  job.tries++;
  job.timer = setTimeout(() => {
    if (pending.has(id)) restart("no answer after 90 s");
  }, PROOF_TIMEOUT_MS);
  pending.set(id, job);
  w.postMessage({ id, circuit: job.circuit, inputs: job.inputs } satisfies ProveRequest);
}

export function proverInfo(): Promise<ProverInfo> {
  start();
  return info!;
}

function prove(circuit: ProveRequest["circuit"], inputs: Record<string, string>) {
  return new Promise<{ proof: Uint8Array; publicInputs: string[] }>((resolve, reject) => {
    send({
      circuit,
      inputs,
      tries: 0,
      fail: reject,
      settle: (r) => {
        if (r.ok) {
          timings.push({ circuit, ms: r.ms });
          resolve({ proof: r.proof, publicInputs: r.publicInputs });
        } else if (r.setup) {
          reject(new ProverSetupFailed(`The prover could not load its setup file from crs.aztec.network (${r.error}). Check your connection or whether something blocks that site, then try again.`));
        } else reject(new Error(r.error));
      },
    });
  });
}

/** Provers for @payday/core's buildRegistration and buildPayment. */
export const workerProvers: Provers = {
  register: { prove: (i: Record<string, string>) => prove("register", i) } as unknown as Provers["register"],
  transfer: { prove: (i: Record<string, string>) => prove("transfer", i) } as unknown as Provers["transfer"],
  withdraw: { prove: (i: Record<string, string>) => prove("withdraw", i) } as unknown as Provers["transfer"],
};
