// "Try to underpay someone": a real payment, one unit short, refused on chain.
// Signed by the connected wallet if there is one, otherwise by a temporary account.
import { useState } from "react";
import { CHEAT } from "../config.ts";
import { getRpc } from "../lib/rpc.ts";
import { tryToCheat, type CheatResult, type CheatStep } from "../lib/cheat.ts";
import { explain, type Problem } from "../lib/errors.ts";
import { useConnection, walletSigner } from "../lib/wallet.ts";
import { Btn, Tx, Wait, short } from "./kit.tsx";
import { Cover, Go, ProblemBox } from "./ui.tsx";

const STEP: Record<CheatStep, string> = {
  account: "Getting test XLM for the fee…",
  pricing: "Pricing the transaction…",
  submitting: "Sending the short payment…",
};

export function Underpay() {
  const conn = useConnection();
  const [step, setStep] = useState<CheatStep | null>(null);
  const [result, setResult] = useState<CheatResult | null>(null);
  const [error, setError] = useState<Problem | null>(null);
  async function run() {
    setResult(null);
    setError(null);
    try {
      setResult(await tryToCheat(await getRpc(), setStep, conn ? walletSigner(conn) : undefined));
    } catch (e) {
      setError(explain(e));
    } finally {
      setStep(null);
    }
  }
  return (
    <section className="band2" id="underpay" aria-labelledby="underpay-title" data-testid="cheat">
      <div className="wrap two">
        <div>
          <h2 id="underpay-title">Try to underpay someone</h2>
          <p className="soft">Send one unit less than a worker signed for. The contract refuses it, and you get the transaction to prove it.</p>
          <p className="soft small" data-testid="underpay-signer">
            {conn
              ? `Your wallet ${short(conn.address)} signs it. It may warn that the transaction will fail: that is the point.`
              : "A temporary account signs it. Its key is forgotten when you leave."}{" "}
            <Go to={`/verify/${CHEAT.vault}/${CHEAT.period}`}>The payroll it targets</Go>
          </p>
          <Btn kind="stop" onClick={run} disabled={step !== null} testid="underpay-send">{step ? "Sending…" : "Send the short payment"}</Btn>
        </div>
        <div className="slip2" aria-live="polite">
          <div><span>Signed salary</span><Cover label="Hidden salary" /></div>
          <div><span>Your payment, one unit less</span><Cover label="Hidden payment" /></div>
          {step && <div className="slip-row"><Wait text={STEP[step]} testid="cheat-step" /></div>}
          {result?.rejected && (
            <div className="slip-out" data-testid="cheat-result">
              <span>Refused by the contract{result.contractError !== undefined ? ` (error ${result.contractError})` : ""}</span>
              <Tx hash={result.txHash!}>See the transaction</Tx>
            </div>
          )}
          {result && !result.rejected && (
            <div className="slip-out bad" data-testid="cheat-result">
              <span>The short payment was accepted. This must never happen.</span>
              <Tx hash={result.txHash!}>See the transaction</Tx>
            </div>
          )}
          {error && <div className="slip-row"><ProblemBox p={error} testid="cheat-error" /></div>}
        </div>
      </div>
    </section>
  );
}
