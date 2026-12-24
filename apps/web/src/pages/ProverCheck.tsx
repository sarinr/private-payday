import { useState } from "react";
import { Keypair } from "@stellar/stellar-sdk";
import { H, randomScalar, scalarMul } from "stellar-confidential-token-sdk";
import { buildPayment, buildRegistration, newAccountKeys } from "@payday/core";
import { DEPLOYMENT } from "../config.ts";
import { proverInfo, timings, workerProvers, type ProverInfo } from "../prover/client.ts";
import { explain, type Problem } from "../lib/errors.ts";
import { ProblemBox, StatusLine, useTitle } from "../components/ui.tsx";

/** Proves one registration and one transfer from random data (no network except the prover setup file). */
export function ProverCheck() {
  useTitle("Prover check");
  const [info, setInfo] = useState<ProverInfo | null>(null);
  const [step, setStep] = useState<string | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [done, setDone] = useState<{ register: number; transfer: number } | null>(null);

  async function run() {
    setDone(null);
    setProblem(null);
    try {
      setStep("Starting the prover…");
      const i = await proverInfo();
      setInfo(i);
      const keys = newAccountKeys(DEPLOYMENT.contracts.token);
      setStep("Making a registration proof (the first one also loads the prover)…");
      const t0 = performance.now();
      await buildRegistration(workerProvers, keys, Keypair.random().publicKey());
      const reg = Math.round(performance.now() - t0);
      setStep("Making a payment proof…");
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
      setDone({ register: reg, transfer: Math.round(performance.now() - t1) });
    } catch (e) {
      setProblem(explain(e));
    } finally {
      setStep(null);
    }
  }

  return (
    <div className="wrap hero">
      <div>
        <h1>Prover check</h1>
        <p className="say">Makes one registration proof and one payment proof in your browser, from random data. Nothing is sent to the blockchain.</p>
        <div className="row"><button className="btn" onClick={run} disabled={step !== null}>{step ? "Proving…" : "Run the prover check"}</button></div>
      </div>
      <section className="sheet" aria-label="Prover check result">
        <div className="title"><h2>Result</h2><span>{info ? (info.isolated ? `Isolated, ${info.threads} threads` : "Not isolated, 1 thread") : "Not run yet"}</span></div>
        {step && <StatusLine text={step} />}
        {problem && <ProblemBox p={problem} />}
        {!step && !problem && !done && <div className="empty">Press the button to make two proofs.</div>}
        {done && (
          <div className="table-wrap" role="region" aria-label="Proof times" tabIndex={0} data-testid="prover-done" data-register-ms={done.register} data-transfer-ms={done.transfer} data-threads={info?.threads} data-isolated={String(info?.isolated)}>
            <table>
              <caption className="vh">Proof times</caption>
              <thead><tr><th scope="col">Proof</th><th scope="col">Time in this browser</th></tr></thead>
              <tbody>
                <tr><td>Registration, with prover loading</td><td className="amt">{(done.register / 1000).toFixed(1)} s</td></tr>
                <tr><td>Payment</td><td className="amt">{(done.transfer / 1000).toFixed(1)} s</td></tr>
              </tbody>
            </table>
            <p className="note">Worker proof times: {timings.map((t) => `${t.circuit} ${(t.ms / 1000).toFixed(1)} s`).join(", ")}.</p>
          </div>
        )}
      </section>
    </div>
  );
}
