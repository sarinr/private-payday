// Proves one registration and one transfer from random data (no network
// except the prover setup file), and shows how long each took here.
import { useState } from "react";
import { Keypair } from "@stellar/stellar-sdk";
import { H, randomScalar, scalarMul } from "stellar-confidential-token-sdk";
import { buildPayment, buildRegistration, newAccountKeys } from "@payday/core";
import { NEW } from "../config.ts";
import { proverInfo, timings, workerProvers, type ProverInfo } from "../prover/client.ts";
import { useJob } from "../lib/job.ts";
import { Btn, Panel } from "../components/kit.tsx";
import { useTitle } from "../components/ui.tsx";

export function ProverCheck() {
  useTitle("Prover check");
  const job = useJob("prover");
  const [info, setInfo] = useState<ProverInfo | null>(null);
  const [done, setDone] = useState<{ register: number; transfer: number } | null>(null);

  const run = () =>
    job.run("Starting the prover…", async (step) => {
      setDone(null);
      const i = await proverInfo();
      setInfo(i);
      const keys = newAccountKeys(NEW.contracts.token);
      step("Making a registration proof (the first one also loads the prover)…");
      const t0 = performance.now();
      await buildRegistration(workerProvers, keys, Keypair.random().publicKey());
      const reg = Math.round(performance.now() - t0);
      step("Making a payment proof…");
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
    }, { long: true });

  return (
    <div className="wrap page2">
      <h1>Prover check</h1>
      <p className="soft">Makes one registration proof and one payment proof in your browser, from random data. Nothing is sent to the blockchain.</p>
      <div className="dash-h"><Panel
        title="Result"
        job={job}
        testid="prover-panel"
        foot={info ? (info.isolated ? `Isolated, ${info.threads} threads.` : "Not isolated, 1 thread.") : "Not run yet."}
        action={<Btn onClick={() => void run()} loading={!!job.busy} testid="prover-run">Run the prover check</Btn>}
      >
        <div className="table-wrap" role="region" aria-label="Proof times" tabIndex={0} data-testid={done ? "prover-done" : undefined} data-register-ms={done?.register} data-transfer-ms={done?.transfer} data-threads={info?.threads} data-isolated={info ? String(info.isolated) : undefined}>
          <table className="t plain">
            <thead><tr><th scope="col">Proof</th><th scope="col">Time in this browser</th></tr></thead>
            <tbody>
              <tr><td>Registration, with prover loading</td><td>{done ? `${(done.register / 1000).toFixed(1)} s` : "—"}</td></tr>
              <tr><td>Payment</td><td>{done ? `${(done.transfer / 1000).toFixed(1)} s` : "—"}</td></tr>
            </tbody>
          </table>
        </div>
        <p className="soft small">{done ? `Worker proof times: ${timings.map((t) => `${t.circuit} ${(t.ms / 1000).toFixed(1)} s`).join(", ")}.` : "\u00a0"}</p>
      </Panel></div>
    </div>
  );
}
