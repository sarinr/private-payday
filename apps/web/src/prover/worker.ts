// Proving runs here, off the main thread: noir_js solves the witness and
// bb.js 0.87.0 (keccak transcript, non-zk flavour) makes the proof.
import "../polyfills.ts";
import { CircuitProver, setUltraHonkBackendLoader } from "stellar-confidential-token-sdk";
import register from "stellar-confidential-token-sdk/circuits/register.json";
import transfer from "stellar-confidential-token-sdk/circuits/transfer.json";
import withdraw from "stellar-confidential-token-sdk/circuits/withdraw.json";

const isolated = (self as unknown as { crossOriginIsolated?: boolean }).crossOriginIsolated === true;
// WebKit (Safari, and every browser on iOS) gets at most 4 threads: with 8,
// its page crashed under load in our tests.
const ua = navigator.userAgent;
const webkit = /AppleWebKit/.test(ua) && !/(Chrome|Chromium|Edg)\//.test(ua);
const threads = isolated ? Math.max(1, Math.min(navigator.hardwareConcurrency || 4, webkit ? 4 : 8)) : 1;

// bb.js starts its own workers relative to its URL, so it is served intact
// from /bb and loaded at run time rather than bundled.
setUltraHonkBackendLoader(async () => {
  const bb = (await import(/* @vite-ignore */ `${self.location.origin}/bb/index.js`)) as {
    UltraHonkBackend: new (bytecode: string, options?: { threads?: number }) => unknown;
  };
  const Base = bb.UltraHonkBackend;
  return class extends (Base as new (b: string, o?: { threads?: number }) => object) {
    constructor(bytecode: string) {
      super(bytecode, { threads });
    }
  } as never;
});

const provers = {
  register: new CircuitProver(register as never),
  transfer: new CircuitProver(transfer as never),
  withdraw: new CircuitProver(withdraw as never),
};

export type ProveRequest = { id: number; circuit: "register" | "transfer" | "withdraw"; inputs: Record<string, string> };
export type ProveResponse =
  | { id: number; ok: true; proof: Uint8Array; publicInputs: string[]; ms: number }
  | { id: number; ok: false; error: string; setup: boolean };

self.postMessage({ ready: true, threads, isolated });

// One proof at a time: noir_js and bb.js are not safe to enter twice at once.
let queue: Promise<void> = Promise.resolve();
self.onmessage = (ev: MessageEvent<ProveRequest>) => {
  queue = queue.then(() => handle(ev.data));
};

async function handle({ id, circuit, inputs }: ProveRequest): Promise<void> {
  const t0 = performance.now();
  try {
    const r = await provers[circuit].prove(inputs);
    const msg: ProveResponse = { id, ok: true, proof: r.proof, publicInputs: r.publicInputs, ms: Math.round(performance.now() - t0) };
    (self as unknown as Worker).postMessage(msg, [r.proof.buffer]);
  } catch (e) {
    const error = String((e as Error)?.message ?? e);
    // A setup failure is a failed download of the CRS (NetCrs / crs.aztec.network).
    const setup = /NetCrs|crs\.aztec|g1\.dat|g2\.dat/i.test(String((e as Error)?.stack ?? "") + error);
    (self as unknown as Worker).postMessage({ id, ok: false, error, setup } satisfies ProveResponse);
  }
}
