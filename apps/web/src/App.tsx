import { useEffect } from "react";
import { OFFICIAL } from "./config.ts";
import { navigate, usePath } from "./lib/router.ts";
import { VerifyPage } from "./pages/Verify.tsx";
import { HowItWorks } from "./components/HowItWorks.tsx";
import { ProverCheck } from "./pages/ProverCheck.tsx";
import { GuestPage } from "./pages/Guest.tsx";

function Header() {
  return (
    <header className="top">
      <a href="/" onClick={(e) => { e.preventDefault(); navigate("/"); }} className="brand">Private Payday</a>
      <span className="tag">Stellar testnet</span>
      <nav>
        <a href={`/verify/${OFFICIAL.vault}/${OFFICIAL.period}`} onClick={(e) => { e.preventDefault(); navigate(`/verify/${OFFICIAL.vault}/${OFFICIAL.period}`); }}>Verify</a>
        <a href="/guest" onClick={(e) => { e.preventDefault(); navigate("/guest"); }}>Try it</a>
        <a href="/how" onClick={(e) => { e.preventDefault(); navigate("/how"); }}>How it works</a>
      </nav>
    </header>
  );
}

export function App() {
  const path = usePath();
  const m = /^\/verify\/([A-Z0-9]{56})\/(\d{6})\/?$/.exec(path);
  useEffect(() => {
    if (path === "/" || path === "") navigate(`/verify/${OFFICIAL.vault}/${OFFICIAL.period}`);
  }, [path]);
  return (
    <>
      <Header />
      <main>
        {m ? <VerifyPage vault={m[1]!} period={Number(m[2])} /> : path === "/how" ? <HowItWorks /> : path === "/prover-check" ? <ProverCheck /> : path === "/guest" ? <GuestPage /> : path === "/" ? null : <p>Page not found.</p>}
      </main>
      <footer>
        Testnet demo. Amounts are not published, but the proofs are not zero-knowledge and come with no formal guarantee that they leak nothing about them (see How it works). Unaudited code.
      </footer>
    </>
  );
}
