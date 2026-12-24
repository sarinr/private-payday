import { useEffect } from "react";
import { OFFICIAL } from "./config.ts";
import { navigate, usePath } from "./lib/router.ts";
import { VerifyPage } from "./pages/Verify.tsx";
import { HowItWorks } from "./components/HowItWorks.tsx";
import { ProverCheck } from "./pages/ProverCheck.tsx";
import { GuestPage } from "./pages/Guest.tsx";
import { ProofPage } from "./pages/Proof.tsx";
import { Go, OZ_ZK_LINK, Out, useTitle } from "./components/ui.tsx";

const OFFICIAL_PATH = `/verify/${OFFICIAL.vault}/${OFFICIAL.period}`;

function Header({ path }: { path: string }) {
  const here = (p: boolean) => (p ? { "aria-current": "page" as const } : {});
  return (
    <header className="wrap top">
      <Go to={OFFICIAL_PATH} className="brand"><i aria-hidden="true" />Private Payday</Go>
      <span className="net">Stellar testnet</span>
      <nav aria-label="Main">
        <Go to={OFFICIAL_PATH} {...here(path.startsWith("/verify/"))}>Check a payroll</Go>
        <Go to="/guest" {...here(path === "/guest")}>Run a payroll</Go>
        <Go to="/how" {...here(path === "/how")}>How it works</Go>
      </nav>
    </header>
  );
}

function NotFound() {
  useTitle("Page not found");
  return (
    <section className="wrap page">
      <h1 className="page-title">This page does not exist</h1>
      <p className="say">The link may be cut short.</p>
      <Go to={OFFICIAL_PATH} className="btn">Check the demo payroll</Go>
    </section>
  );
}

export function App() {
  const path = usePath();
  const m = /^\/verify\/([A-Z0-9]{56})\/(\d{6})\/?$/.exec(path);
  useEffect(() => {
    if (path === "/" || path === "") navigate(OFFICIAL_PATH);
  }, [path]);
  useEffect(() => {
    scrollTo(0, 0);
  }, [path]);
  return (
    <>
      <a className="skip-link" href="#main">Skip to content</a>
      <Header path={path} />
      <main id="main" tabIndex={-1}>
        {m ? (
          <VerifyPage key={`${m[1]}-${m[2]}`} vault={m[1]!} period={Number(m[2])} />
        ) : path === "/how" ? (
          <HowItWorks />
        ) : path === "/prover-check" ? (
          <ProverCheck />
        ) : path === "/guest" ? (
          <GuestPage />
        ) : path === "/proof" ? (
          <ProofPage />
        ) : path === "/" ? null : (
          <NotFound />
        )}
      </main>
      <footer className="wrap">
        <div className="foot">
        <p>
          Test money only. Unaudited code. Amounts are not published, but the proofs are not zero-knowledge and may leak information about them.{" "}
          <Out href={OZ_ZK_LINK} data-testid="zk-link">Read OpenZeppelin's explanation.</Out>
        </p>
        <nav aria-label="More">
          <Go to="/proof">Check a salary proof</Go>
          <Go to="/prover-check">Prover check</Go>
          <Out href="https://github.com/sarinr/private-payday">Source code</Out>
        </nav>
        </div>
      </footer>
    </>
  );
}
