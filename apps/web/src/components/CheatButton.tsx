import { useState } from "react";
import { CHEAT, txLink } from "../config.ts";
import { getRpc } from "../lib/rpc.ts";
import { tryToCheat, type CheatResult, type CheatStep } from "../lib/cheat.ts";

const STEP_TEXT: Record<CheatStep, string> = {
  account: "Creating a temporary testnet account for you (friendbot)…",
  pricing: "Pricing the transaction at today's testnet fees…",
  submitting: "Submitting a payment one unit below the worker's agreed salary…",
};

export function CheatButton() {
  const [step, setStep] = useState<CheatStep | null>(null);
  const [result, setResult] = useState<CheatResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setResult(null);
    setError(null);
    try {
      const r = await tryToCheat(await getRpc(), setStep);
      setResult(r);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setStep(null);
    }
  }

  return (
    <div className="panel cheat" data-testid="cheat">
      <h2>Try to cheat</h2>
      <p>
        Act as a dishonest employer: send worker #{CHEAT.agreement_id} of a demo run a real confidential payment that is <b>one unit short</b> of their
        signed salary. The payment carries a real proof for that amount. The payroll contract's match check should refuse it.
      </p>
      <button onClick={run} disabled={step !== null}>{step ? "Working…" : "Try to cheat"}</button>
      {step && <p className="loading" data-testid="cheat-step">{STEP_TEXT[step]}</p>}
      {result && result.rejected && (
        <p className="cheat-result ok" data-testid="cheat-result">
          Refused by the contract{result.contractError !== undefined ? <>: <b>error {result.contractError}</b> (the payment does not match the signed agreement)</> : " (the transaction failed; its error code was not readable)"}.{" "}
          <a href={txLink(result.txHash!)} target="_blank" rel="noreferrer">See the failed transaction</a>. Nothing moved.
        </p>
      )}
      {result && !result.rejected && (
        <p className="cheat-result bad" data-testid="cheat-result">
          The underpayment was accepted. This must never happen; please report it. <a href={txLink(result.txHash!)} target="_blank" rel="noreferrer">Transaction</a>
        </p>
      )}
      {error && <p className="error" data-testid="cheat-error">Could not run the test: {error}</p>}
      <p className="hint">Your temporary account is a fresh testnet account; its key never leaves this page and is forgotten when you leave.</p>
    </div>
  );
}
