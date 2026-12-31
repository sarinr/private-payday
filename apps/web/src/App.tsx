import { useEffect } from "react";
import { restoreWallet, useConnection } from "./lib/wallet.ts";
import { usePath } from "./lib/router.ts";
import { HowItWorks } from "./components/HowItWorks.tsx";
import { ProverCheck } from "./pages/ProverCheck.tsx";
import { HomePage } from "./pages/Home.tsx";
import { CheckPage, latestPeriod } from "./pages/Check.tsx";
import { navigate } from "./lib/router.ts";
import { DemoPage, demoInTab } from "./pages/Demo.tsx";
import { ToDashboard, WalletOnly } from "./pages/Dashboard.tsx";
import { EmployerPage } from "./pages/Employer.tsx";
import { EmployeePage } from "./pages/Employee.tsx";
import { AuditorPage } from "./pages/Auditor.tsx";
import { oldPath } from "./lib/area.ts";
import { JoinPage } from "./pages/Join.tsx";
import { Header } from "./components/Header.tsx";
import { Go, Out, useTitle } from "./components/ui.tsx";

/** /verify/<vault> without a month: opens the vault's latest month. */
function LatestMonth({ vault }: { vault: string }) {
  useEffect(() => {
    void latestPeriod(vault).then((p) => navigate(`/verify/${vault}/${p}`, true));
  }, [vault]);
  return <CheckPage vault={vault} period={0} />;
}

function NotFound() {
  useTitle("Page not found");
  return (
    <section className="wrap page2">
      <h1>This page does not exist</h1>
      <p className="soft">The link may be cut short.</p>
      <p><Go to="/">Go to the home page</Go></p>
    </section>
  );
}

export function App() {
  const path = usePath();
  const verify = /^\/verify\/([A-Z0-9]{56})\/(\d{6})\/?$/.exec(path);
  const verifyLatest = /^\/verify\/(C[A-Z0-9]{55})\/?$/.exec(path);
  useEffect(() => {
    // Old /how#limits links open How it works at the top.
    scrollTo(0, 0);
  }, [path]);
  useEffect(() => {
    void restoreWallet();
  }, []);
  const connected = !!useConnection();
  const old = oldPath(path, { connected, demoOpen: demoInTab() });
  useEffect(() => {
    if (old === "/demo") navigate("/demo", true);
    if (path === "/dashboard" && !connected) navigate("/employer", true);
  }, [old, path, connected]);
  const page = verify ? (
    <CheckPage key={`${verify[1]}-${verify[2]}`} vault={verify[1]!} period={Number(verify[2])} />
  ) : verifyLatest ? (
    <LatestMonth vault={verifyLatest[1]!} />
  ) : path === "/" || path === "" ? (
    <HomePage />
  ) : path === "/check" ? (
    <CheckPage />
  ) : path === "/proof" ? (
    <CheckPage proof />
  ) : path === "/dashboard" || old === "dashboard" ? (
    connected ? <WalletOnly role="employer">{() => <ToDashboard />}</WalletOnly> : null
  ) : old ? null : /^\/demo\/?$/.test(path) ? (
    <DemoPage />
  ) : /^\/employer(\/payroll)?\/?$/.test(path) ? (
    <EmployerPage steps={path.startsWith("/employer/payroll")} />
  ) : /^\/employee\/?$/.test(path) ? (
    <EmployeePage />
  ) : /^\/auditor\/?$/.test(path) ? (
    <AuditorPage />
  ) : path === "/join" ? (
    <JoinPage />
  ) : path === "/how" ? (
    <HowItWorks />
  ) : path === "/prover-check" ? (
    <ProverCheck />
  ) : (
    <NotFound />
  );
  return (
    <>
      <a className="skip-link" href="#main">Skip to content</a>
      <Header path={path} />
      <main id="main" tabIndex={-1}>{page}</main>
      <footer className="wrap foot2">
        <p>Test money only. Unaudited code.</p>
        <nav aria-label="More">
          <Go to="/demo">Try the demo</Go>
          <Go to="/how">How it works</Go>
          <Go to="/auditor">For auditors</Go>
          <Go to="/prover-check">Prover check</Go>
          <Out href="https://github.com/sarinr/private-payday">Source code</Out>
        </nav>
      </footer>
    </>
  );
}
