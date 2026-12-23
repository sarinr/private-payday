import { useState } from "react";
import { CHEAT, txLink } from "../config.ts";
import { getRpc } from "../lib/rpc.ts";
import { tryToCheat, type CheatResult, type CheatStep } from "../lib/cheat.ts";
import { explain, type Problem } from "../lib/errors.ts";
import { Cover, Go, Out, ProblemBox, StatusLine } from "./ui.tsx";

const STEP_TEXT: Record<CheatStep, string> = {
  account: "Getting a temporary testnet account from Stellar's faucet…",
  pricing: "Pricing the transaction at today's testnet fees…",
  submitting: "Sending the short payment to the contract…",
};

/** "Try to underpay someone": a real payment, one unit short, refused on chain. */
export function CheatBand() {
  const [step, setStep] = useState<CheatStep | null>(null);
  const [result, setResult] = useState<CheatResult | null>(null);
  const [error, setError] = useState<Problem | null>(null);

  async function run() {
    setResult(null);
    setError(null);
    try {
      setResult(await tryToCheat(await getRpc(), setStep));
    } catch (e) {
      setError(explain(e));
    } finally {
      setStep(null);
    }
  }

  return (
    <section className="band" id="cheat" aria-labelledby="cheat-title" data-testid="cheat">
      <div className="wrap two">
        <div>
          <h2 id="cheat-title">Pay one unit less and the contract refuses</h2>
          <p>
            You play a dishonest employer. The payment is real and carries a valid proof, but it is one unit below the salary worker {CHEAT.agreement_id} signed in a separate demo run (
            <Go to={`/verify/${CHEAT.vault}/${CHEAT.period}`}>see that run</Go>).
          </p>
          <p>A temporary testnet account sends it. Its key stays in this page and is forgotten when you leave.</p>
          <div className="row" style={{ marginTop: 24 }}>
            <button className="btn stop" onClick={run} disabled={step !== null}>{step ? "Sending…" : "Send the short payment"}</button>
          </div>
        </div>
        <div className="slip" aria-live="polite">
          <div><span>Agreed with worker {CHEAT.agreement_id}</span><Cover label="Hidden salary" /></div>
          <div><span>Your payment</span><span><Cover label="Hidden payment" />&nbsp; one unit less</span></div>
          {step && <StatusLine text={STEP_TEXT[step]} testid="cheat-step" />}
          {result?.rejected && (
            <div className="out" data-testid="cheat-result">
              Refused by the contract{result.contractError !== undefined ? `, error ${result.contractError}` : ""}
              <small>
                The payment does not match the signed agreement. Nothing moved.{" "}
                <Out href={txLink(result.txHash!)}>See the failed transaction</Out>
              </small>
            </div>
          )}
          {result && !result.rejected && (
            <div className="out accepted" data-testid="cheat-result">
              The short payment was accepted. This must never happen.
              <small><Out href={txLink(result.txHash!)}>See the transaction</Out> and please report it.</small>
            </div>
          )}
          {error && <ProblemBox p={error} testid="cheat-error" />}
        </div>
      </div>
    </section>
  );
}
