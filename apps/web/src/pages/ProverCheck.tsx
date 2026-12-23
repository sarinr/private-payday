import { useState } from "react";
import { Keypair } from "@stellar/stellar-sdk";
import { H, randomScalar, scalarMul } from "stellar-confidential-token-sdk";
import { buildPayment, buildRegistration, newAccountKeys } from "@payday/core";
import { DEPLOYMENT } from "../config.ts";
import { proverInfo, timings, workerProvers, type ProverInfo } from "../prover/client.ts";

/** Proves one registration and one transfer from random data (no network except the prover setup file). */
export function ProverCheck() {
  const [info, setInfo] = useState<ProverInfo | null>(null);
  const [lines, setLines] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ register: number; transfer: number } | null>(null);
  const add = (s: string) => setLines((l) => [...l, s]);

  async function run() {
    setBusy(true);
    setDone(null);
    setLines([]);
    try {
      const i = await proverInfo();
      setInfo(i);
      add(i.isolated ? `Cross-origin isolated: proving with ${i.threads} threads.` : "Not cross-origin isolated: proving with one thread, which is slower.");
      const keys = newAccountKeys(DEPLOYMENT.contracts.token);
      const t0 = performance.now();
      await buildRegistration(workerProvers, keys, Keypair.random().publicKey());
      const reg = Math.round(performance.now() - t0);
      add(`Registration proof: ${(reg / 1000).toFixed(1)} s (includes loading the prover and its setup file)`);
      const t1 = performance.now();
      await buildPayment(workerProvers, {
        vaultKeys: keys,
        state: { v: 10_000_0000000n, r: randomScalar() },
        amount: 1_234_0000000n,
        rA: randomScalar(),
        workerPvk: scalarMul(randomScalar(), H),
        auditorRecipient: scalarMul(randomScalar(), H),
        auditorSender: scalarMul(randomScalar(), H),
      });
      const tr = Math.round(performance.now() - t1);
      add(`Transfer proof: ${(tr / 1000).toFixed(1)} s`);
      setDone({ register: reg, transfer: tr });
    } catch (e) {
      add(`Failed: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section>
      <h1>Prover check</h1>
      <p className="lead">Makes one registration proof and one payment proof in your browser, from random data. Nothing is sent to the blockchain.</p>
      <button onClick={run} disabled={busy}>{busy ? "Proving…" : "Run the prover check"}</button>
      <ul data-testid="prover-lines">{lines.map((l, i) => <li key={i}>{l}</li>)}</ul>
      {done && (
        <p data-testid="prover-done" data-register-ms={done.register} data-transfer-ms={done.transfer} data-threads={info?.threads} data-isolated={String(info?.isolated)}>
          Done. Worker proof times: {timings.map((t) => `${t.circuit} ${(t.ms / 1000).toFixed(1)} s`).join(", ")}.
        </p>
      )}
    </section>
  );
}
