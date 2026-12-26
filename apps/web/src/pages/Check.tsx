// Check: a payroll (by link or vault address) or a salary proof.
import { useEffect, useState } from "react";
import { OFFICIAL, contractLink } from "../config.ts";
import { navigate } from "../lib/router.ts";
import { getRpc } from "../lib/rpc.ts";
import { Btn, dayMonth } from "../components/kit.tsx";
import { ChecksList, RunCard, useVerification } from "../components/RunCard.tsx";
import { Go, Out, useTitle } from "../components/ui.tsx";
import { ProofChecker } from "./Proof.tsx";

/** Reads "/verify/<vault>/<period>", a full link, or a bare vault address. */
function parseTarget(s: string): { vault: string; period?: number } | null {
  const t = s.trim();
  const m = /(C[A-Z2-7]{55})(?:\/(\d{6}))?/.exec(t);
  return m ? { vault: m[1]!, period: m[2] ? Number(m[2]) : undefined } : null;
}

/** When the payday plan of this run was armed, read from the vault's events: information only. */
function usePreparedAt(vault: string, period: number): number | null {
  const [at, setAt] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const { fetchContractEvents, scValToNative, xdr } = await import("@payday/core");
        const rpc = await getRpc();
        const evs = await fetchContractEvents(rpc, [vault]);
        for (const e of evs) {
          const t = e.topics.map((x) => scValToNative(xdr.ScVal.fromXDR(x, "base64")));
          if (t[0] === "plan_armed" && Number(t[1]) === period) {
            const tx = await rpc.rawGetTransaction(e.txHash);
            if (live && tx?.createdAt) setAt(Number(tx.createdAt));
          }
        }
      } catch {
        /* information only */
      }
    })();
    return () => {
      live = false;
    };
  }, [vault, period]);
  return at;
}

/** The vault's last opened month (the official run's month if it can't be read). */
export async function latestPeriod(vault: string): Promise<number> {
  try {
    const { VaultClient } = await import("@payday/core");
    const next = await new VaultClient(await getRpc(), vault).nextPeriod();
    return next ? (next % 100 === 1 ? next - 89 : next - 1) : OFFICIAL.period;
  } catch {
    return OFFICIAL.period;
  }
}

export function CheckPage({ vault, period, proof }: { vault?: string; period?: number; proof?: boolean }) {
  useTitle(proof ? "Check a salary proof" : "Check a payroll");
  const [input, setInput] = useState(vault ?? OFFICIAL.vault);
  const [bad, setBad] = useState(false);
  // With no payroll named, the page checks the demo payroll.
  const target = vault && period ? { vault, period } : vault ? null : { vault: OFFICIAL.vault, period: OFFICIAL.period };
  const v = useVerification(target?.vault ?? null, target?.period ?? null);
  const preparedAt = usePreparedAt(target?.vault ?? "", target?.period ?? 0);

  async function go() {
    const t = parseTarget(input);
    if (!t) return setBad(true);
    setBad(false);
    navigate(`/verify/${t.vault}/${t.period ?? (await latestPeriod(t.vault))}`);
  }

  if (proof) {
    return (
      <div className="wrap page2">
        <h1>Check a salary proof</h1>
        <p className="soft">A worker can prove one salary to someone without showing anything else.</p>
        <p><Go to="/check">Check a payroll instead</Go></p>
        <ProofChecker />
      </div>
    );
  }

  return (
    <div className="wrap page2">
      <h1>Check a payroll</h1>
      <form className="field-row" onSubmit={(e) => { e.preventDefault(); void go(); }}>
        <label htmlFor="target">Payroll link or vault address</label>
        <div>
          <input id="target" className="inp" value={input} onChange={(e) => { setInput(e.target.value); setBad(false); }} spellCheck={false} autoComplete="off" aria-invalid={bad} aria-describedby={bad ? "target-err" : undefined} data-testid="check-input" />
          <Btn type="submit" testid="check-go">Check</Btn>
        </div>
        <p id="target-err" className="err" role={bad ? "alert" : undefined}>{bad ? "That is not a payroll link or a vault address (C…)." : "\u00a0"}</p>
      </form>
      <p><Go to="/proof">Check a salary proof instead</Go></p>
      {target && (
        <>
          <div className="check-grid">
            <RunCard v={v} payments />
            <ChecksList v={v} />
          </div>
          <p className="soft" data-testid={preparedAt ? "prepared-at" : undefined}>{preparedAt ? `Payday for this month was prepared on ${dayMonth(preparedAt)}. This is information, not one of the checks.` : "\u00a0"}</p>
          <section className="own" aria-labelledby="own-title">
            <div>
              <h2 id="own-title">Don't take our word for it</h2>
              <p className="soft">See the same payroll without this website.</p>
            </div>
            <div>
              <p><Out href={contractLink(target.vault)}>Open the contract on Stellar Expert</Out></p>
              <p className="soft">Or run the check on your computer, from a fresh clone:</p>
              <pre className="cmd" data-testid="verify-command" tabIndex={0} role="region" aria-label="Command to check this payroll yourself">{`git clone https://github.com/sarinr/private-payday && cd private-payday\npnpm install\npnpm verify ${target.vault} ${target.period}`}</pre>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
