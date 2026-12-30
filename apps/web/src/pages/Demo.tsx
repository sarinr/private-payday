// The demo: temporary accounts made by this page, or a demo company that pays your wallet. The start
// choices are kept in this tab, so a reload returns to the same place.
import { useState, useSyncExternalStore } from "react";
import { demoOpen, useBook, setBook } from "../lib/book.ts";
import { NEW, NEW_CIRCLE } from "../config.ts";
import { connectWallet, getConnection, isAway, useConnection } from "../lib/wallet.ts";
import { useView, workerIndex } from "../lib/view.ts";
import { getRpc } from "../lib/rpc.ts";
import { read, readJson, remove, write } from "../lib/store.ts";
import { download } from "../lib/session.ts";
import { newTempBook } from "../lib/engine.ts";
import { useJob } from "../lib/job.ts";
import { useFlying } from "../lib/flight.ts";
import { clearDemo, demoFinished } from "../lib/demo-data.ts";
import { Btn, Choice, Panel } from "../components/kit.tsx";
import { Go, useTitle } from "../components/ui.tsx";
import { EmployerView } from "./payroll/Employer.tsx";
import { WorkerView } from "./payroll/Worker.tsx";
import { Away } from "./Dashboard.tsx";
import { AuditorView } from "./payroll/Auditor.tsx";
import { TempGetPaid, WalletGetPaid } from "./payroll/WalletPayroll.tsx";

type Task = "pay" | "paid";
interface StartState {
  task: Task;
  /** "Get paid" that was started: with the wallet, or with a temporary account. */
  go?: "paid" | "temp-paid";
}
const KEY = "payday.start.v1";

/** Measured on testnet with the browser tests on 26 Dec 2026 (start to paid: 175 s in Chrome; getting paid, with reloads: 236 s in Firefox). */
export const MEASURED = { tempPayroll: "about 3 minutes", getPaid: "about 4 minutes" };

// The start choices live outside the components, so the payroll page can
// render each flow from one place: a flow never remounts when its payroll
// is first written to the tab.
let startState: StartState = readJson<StartState>("session", KEY) ?? { task: "pay" };
const startSubs = new Set<() => void>();
function saveStart(s: StartState) {
  startState = s;
  write("session", KEY, JSON.stringify(s));
  startSubs.forEach((f) => f());
}
function clearStart() {
  saveStart({ task: startState.task });
  remove("session", KEY);
}
function useStart(): StartState {
  return useSyncExternalStore(
    (cb) => {
      startSubs.add(cb);
      return () => startSubs.delete(cb);
    },
    () => startState,
  );
}

function Start() {
  useTitle("Try the demo");
  const st = useStart();
  const job = useJob("start");
  const walletJob = useJob("start-wallet");

  async function go() {
    if (st.task === "paid") return saveStart({ ...st, go: "temp-paid" });
    await job.run("Getting test XLM for the temporary accounts…", async (step) => {
      await newTempBook(await getRpc(), st.task, 3, step);
      clearStart();
    }, { long: true });
  }
  async function withWallet() {
    await walletJob.run("Connecting…", async () => {
      if (!getConnection()) await connectWallet();
      saveStart({ ...st, go: "paid" });
    });
  }
  const busy = !!job.busy || !!walletJob.busy;
  return (
    <div className="wrap narrow">
      <h1 className="h1">What do you want to try?</h1>
      <div className="choices" role="radiogroup" aria-label="Demo">
        <Choice title="Pay a team" text="You are the employer. This page plays your workers." selected={st.task === "pay"} onSelect={() => saveStart({ ...st, task: "pay" })} testid="task-pay" />
        <Choice title="Get paid" text="A demo company hires you. Sign, get paid, withdraw." selected={st.task === "paid"} onSelect={() => saveStart({ ...st, task: "paid" })} testid="task-paid" />
      </div>
      <Panel
        job={walletJob.busy || walletJob.problem ? walletJob : job}
        testid="start"
        foot={<span data-testid="measured">{`Nothing to install: this page makes temporary accounts. ${st.task === "pay" ? `A payroll from start to paid took ${MEASURED.tempPayroll}` : `Getting paid took ${MEASURED.getPaid}`} in our tests.`}</span>}
        action={
          <div className="row">
            {st.task === "paid" && <Btn kind="quiet" onClick={withWallet} loading={!!walletJob.busy} disabled={busy} testid="start-wallet">Try it with my wallet</Btn>}
            <Btn onClick={go} loading={!!job.busy} disabled={busy} testid="start-go">Start the demo</Btn>
          </div>
        }
      />
    </div>
  );
}

/** Temporary accounts: "Viewing as" picks the role. */
function TempPayroll() {
  const book = useBook()!;
  const view = useView();
  if (view === "auditor" && book.company) return <AuditorView />;
  const wi = workerIndex(view);
  if (wi >= 0 && book.company) return <WorkerView index={wi} />;
  return <EmployerView />;
}

/** A payroll made with a factory this page no longer creates payrolls in. */
function OldDeployment() {
  return (
    <div className="wrap narrow" data-testid="old-deployment">
      <h1 className="h1">This payroll was made with an earlier deployment</h1>
      <p className="soft">This page now creates payrolls with newer contracts. The earlier payroll is still on testnet, and its check link still works.</p>
      <div className="row"><Btn onClick={() => setBook(null)} testid="fresh-start">Start a new payroll</Btn></div>
    </div>
  );
}

// The payroll the live site kept in a tab before these contracts (test keys included).
const EARLIER = "payday.guest.v1";
const EARLIER_SEEN = "payday.guest.v1.seen";

/** Whether this tab has a demo to go on with: old /payroll links open it, also with a wallet connected. */
export const demoInTab = () => demoOpen() || !!startState.go || (!!read("session", EARLIER) && !read("session", EARLIER_SEEN));

/** A payroll from the earlier version of this page in this tab: explained, offered as a file, never deleted. */
function EarlierPayroll({ raw, onDone }: { raw: string; onDone: () => void }) {
  let c: { name?: string; vault?: string; period?: number } | undefined;
  try {
    c = (JSON.parse(raw) as { company?: { name?: string; vault?: string; period?: number } }).company;
  } catch {
    c = undefined;
  }
  return (
    <div className="wrap narrow" data-testid="earlier-payroll">
      <h1 className="h1">This tab has a payroll from the earlier version</h1>
      <p className="soft">Its money and records stay on testnet. This page now uses newer contracts and can't continue it, so it is kept in this tab as it was.</p>
      <div className="stack">
        {c?.vault && c.period ? <p><Go to={`/verify/${c.vault}/${c.period}`}>Check {c.name ?? "its payroll"}</Go></p> : null}
        <p><Btn kind="link" onClick={() => download("payday-earlier-payroll.json", raw)} testid="earlier-download">Download it as a file</Btn> <span className="small soft">It holds the test accounts' keys in plain text.</span></p>
        <div className="row"><Btn onClick={() => { write("session", EARLIER_SEEN, "1"); onDone(); }} testid="earlier-start">Start a new payroll</Btn></div>
      </div>
    </div>
  );
}

/** The demo, and a way to a new one once it is finished. */
export function DemoPage() {
  const book = useBook();
  const running = useFlying();
  return (
    <>
      <DemoFlow />
      {demoFinished(book) && <div className="wrap again"><Btn kind="quiet" disabled={running} onClick={() => { clearDemo(); clearStart(); location.reload(); }} testid="demo-again">Start another demo</Btn></div>}
    </>
  );
}

function DemoFlow() {
  const book = useBook();
  const st = useStart();
  const conn = useConnection();
  const [, seen] = useState(0);
  if (book && ![NEW.contracts.factory, NEW_CIRCLE.contracts.factory].includes(book.factory)) return <OldDeployment />;
  const earlier = !book && !read("session", EARLIER_SEEN) ? read("session", EARLIER) : null;
  if (earlier) return <EarlierPayroll raw={earlier} onDone={() => seen((n) => n + 1)} />;
  // One place per flow: the same component stays mounted from the start choice through the whole flow.
  const flow =
    book?.visitor === "temp" || (!book && st.go === "temp-paid") ? "temp-paid"
    : book?.mode === "temp" ? "temp"
    : book?.mode === "wallet" || (st.go === "paid" && conn) ? "wallet-paid"
    : "start";
  if (flow === "temp-paid") return <TempGetPaid key="flow" />;
  if (flow === "temp") return <TempPayroll key="flow" />;
  if (flow === "wallet-paid" && conn && isAway(conn.status)) return <Away status={conn.status} />;
  if (flow === "wallet-paid") return <WalletGetPaid key="flow" onExit={() => { setBook(null); clearStart(); }} />;
  return <Start key="flow" />;
}

export { clearStart };
