import { useState } from "react";
import { SALARY_PROOF_MAX_BYTES, checkSalaryProof, formatAmount, monthName, type SalaryProofResult } from "@payday/core";
import { DEPLOYMENTS, accountLink, contractLink } from "../config.ts";
import { getRpc } from "../lib/rpc.ts";
import { Go, Mark, Out, useTitle } from "../components/ui.tsx";
import { Loading, Skel, SkelLines } from "../components/kit.tsx";

type Shown = SalaryProofResult | { result: "TOO_BIG" } | null;

/** Checks a worker's salary proof file. The file is read in this browser and never uploaded. */
export function ProofPage() {
  useTitle("Check a salary proof");
  return (
    <div className="wrap hero">
      <div>
        <h1>Check a salary proof</h1>
        <p className="say">A worker can give you a file that proves their own salary in one payroll. This page reads it in your browser and checks it against Stellar testnet. The file is never uploaded.</p>
      </div>
      <ProofChecker />
    </div>
  );
}

/** The proof file picker and result. */
export function ProofChecker() {
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState<Shown>(null);
  const [text, setText] = useState<string | null>(null);

  async function check(t: string) {
    setBusy(true);
    setShown(null);
    try {
      setShown(await checkSalaryProof(await getRpc(), DEPLOYMENTS, t));
    } catch {
      setShown({ result: "COULD_NOT_CHECK", what: "Stellar RPC", error: "" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <p className="soft">It proves that this payroll paid this worker account this salary for that month. It does not prove that the person who gave you the file controls the worker account, or who the employer is in real life.</p>
      <section className="sheet" aria-label="Salary proof check">
        <div className="title"><h2>Proof file</h2><span>Read in this browser only</span></div>
        <div className="act">
          <label>
            Choose a salary proof file
            <input
              type="file"
              accept="application/json,.json"
              data-testid="proof-file"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                setText(null);
                if (!f) return;
                if (f.size > SALARY_PROOF_MAX_BYTES) {
                  setShown({ result: "TOO_BIG" });
                  return;
                }
                const t = await f.text();
                setText(t);
                await check(t);
              }}
            />
          </label>
        </div>
        {busy && <Loading label="Checking the proof"><div className="act result"><h3><Skel w={140} h={24} /></h3><SkelLines n={4} /></div></Loading>}
        {!busy && shown && <ProofResult r={shown} retry={text ? () => check(text) : undefined} />}
      </section>
    </div>
  );
}

function ProofResult({ r, retry }: { r: Exclude<Shown, null>; retry?: () => void }) {
  if (r.result === "PAID") {
    return (
      <div className="act result" data-testid="proof-result" data-result="PAID">
        <h3><Mark kind="ok" /> Paid</h3>
        <table className="workers proof-table">
          <caption className="vh">What the proof shows</caption>
          <tbody>
            <tr><th scope="row">Worker</th><td><Out href={accountLink(r.worker)}>{r.worker}</Out></td></tr>
            <tr><th scope="row">Company</th><td>{r.company.name} <span className="soft">(the name the employer gave; not checked)</span></td></tr>
            <tr><th scope="row">Employer account</th><td><Out href={accountLink(r.company.employer)}>{r.company.employer}</Out></td></tr>
            <tr><th scope="row">Month</th><td>{monthName(r.period)}</td></tr>
            <tr><th scope="row">Salary</th><td className="amt" data-testid="proof-amount">{formatAmount(r.amount, r.asset)}</td></tr>
          </tbody>
        </table>
        <p className="note">
          Agreement {r.agreementId} in <Out href={contractLink(r.company.vault)}>this payroll vault</Out>, created by this project's factory and running the published code. <Go to={`/verify/${r.company.vault}/${r.period}`}>Check the whole payroll</Go>
        </p>
      </div>
    );
  }
  const [title, kind, detail] =
    r.result === "MISMATCH"
      ? ["This proof does not match the payroll", "bad" as const, `${r.reason}.`]
      : r.result === "NOT_PAID"
        ? ["Not paid yet", "wait" as const, `${r.reason}.`]
        : r.result === "COULD_NOT_CHECK"
          ? ["Could not check", "wait" as const, "Stellar testnet did not answer, so nothing was concluded. Try again in a minute."]
          : r.result === "TOO_BIG"
            ? ["This file is too large to be a salary proof", "bad" as const, `A salary proof is under ${SALARY_PROOF_MAX_BYTES} bytes. The file was not read.`]
            : ["This file is not a valid salary proof", "bad" as const, `${r.reason}.`];
  return (
    <div className="act result" data-testid="proof-result" data-result={r.result}>
      <h3><Mark kind={kind} /> {title}</h3>
      <p>{detail.charAt(0).toUpperCase() + detail.slice(1)}</p>
      {r.result === "COULD_NOT_CHECK" && retry && <button type="button" className="b b-quiet b-small" onClick={retry}>Try again</button>}
    </div>
  );
}
