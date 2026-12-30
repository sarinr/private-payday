// Home: headline, the live payroll, the underpay test, four short points.
import { FUNDING_CHAINS } from "@payday/core";
import { OFFICIAL } from "../config.ts";
import { ConnectButton } from "../components/Header.tsx";
import { navigate } from "../lib/router.ts";
import { useConnection } from "../lib/wallet.ts";
import { Go, useTitle } from "../components/ui.tsx";
import { RunCard, useVerification } from "../components/RunCard.tsx";
import { Underpay } from "../components/Underpay.tsx";

const POINTS = [
  ["Set payday once", "Prepare the payments, then go offline."],
  ["Pay from your chain", `Bring USDC from ${FUNDING_CHAINS.length} EVM networks.`],
  ["Let an agent run it", "It can start payday, never change it."],
  ["Spend privately", "Workers send pay on without showing the amount."],
] as const;

export function HomePage() {
  const conn = useConnection();
  useTitle("Pay your team in stablecoins. Keep salaries private.");
  const v = useVerification(OFFICIAL.vault, OFFICIAL.period);
  return (
    <>
      <section className="wrap hero2">
        <div className="hero2-text">
          <h1>Pay your team in stablecoins. Keep salaries private.</h1>
          <p className="lead">Lock the total, set payday, and each worker gets exactly what they agreed.</p>
          <div className="row">
            {conn ? <Go to="/dashboard" className="b b-main b-a" data-testid="start">Open my dashboard</Go> : (
              <>
                <ConnectButton className="b b-main" label="Start a payroll" testid="start" onConnected={() => navigate("/dashboard")} />
                <Go to="/demo" className="b b-quiet b-a" data-testid="demo">Try the demo</Go>
              </>
            )}
            <Go to={`/verify/${OFFICIAL.vault}/${OFFICIAL.period}`}>Check this one</Go>
          </div>
        </div>
        <RunCard v={v} />
      </section>
      <Underpay />
      <section className="wrap points" aria-label="What it does">
        {POINTS.map(([t, d]) => (
          <div key={t}>
            <h2>{t}</h2>
            <p className="soft">{d}</p>
          </div>
        ))}
      </section>
    </>
  );
}
