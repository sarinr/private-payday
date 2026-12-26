// Payroll: the start screen, then the employer, worker or auditor view. The
// start choices are kept in this tab, so a reload returns to the same place.
import { useState } from "react";
import { useBook, setBook } from "../lib/book.ts";
import { NEW, NEW_CIRCLE } from "../config.ts";
import { connectWallet, getConnection, useConnection } from "../lib/wallet.ts";
import { useView, workerIndex } from "../lib/view.ts";
import { getRpc } from "../lib/rpc.ts";
import { readJson, remove, write } from "../lib/store.ts";
import { newTempBook } from "../lib/engine.ts";
import { useJob } from "../lib/job.ts";
import { Btn, Choice, Panel } from "../components/kit.tsx";
import { useTitle } from "../components/ui.tsx";
import { EmployerView } from "./payroll/Employer.tsx";
import { WorkerView } from "./payroll/Worker.tsx";
import { AuditorView } from "./payroll/Auditor.tsx";
import { TempGetPaid, WalletPayroll } from "./payroll/WalletPayroll.tsx";

type Task = "pay" | "paid";
type Account = "wallet" | "temp";
interface StartState {
  task: Task;
  account: Account;
  /** The wallet flow the person went on to, or the temporary "Get paid". */
  go?: Task | "temp-paid";
}
const KEY = "payday.start.v1";

/** Measured on testnet with the browser tests on 26 Dec 2026 (start to paid: 175 s in Chrome; getting paid, with reloads: 236 s in Firefox). */
export const MEASURED = { tempPayroll: "about 3 minutes", getPaid: "about 4 minutes" };

function Start() {
  useTitle("Start a payroll");
  const conn = useConnection();
  const [st, setSt] = useState<StartState>(() => readJson<StartState>("session", KEY) ?? { task: "pay", account: "wallet" });
  const job = useJob("start");
  const save = (s: StartState) => {
    setSt(s);
    write("session", KEY, JSON.stringify(s));
  };

  if ((st.go === "pay" || st.go === "paid") && conn) return <WalletPayroll task={st.go} onExit={() => save({ ...st, go: undefined })} />;
  if (st.go === "temp-paid") return <TempGetPaid />;

  async function go() {
    if (st.account === "wallet") {
      await job.run("Connecting…", async () => {
        if (!getConnection()) await connectWallet();
        save({ ...st, go: st.task });
      });
      return;
    }
    if (st.task === "paid") return save({ ...st, go: "temp-paid" });
    await job.run("Getting test XLM for the temporary accounts…", async (step) => {
      await newTempBook(await getRpc(), st.task, 3, step);
      remove("session", KEY);
    });
  }
  const label = st.account === "wallet" ? (conn ? "Continue with my wallet" : "Connect wallet") : "Make temporary accounts";
  return (
    <div className="wrap narrow">
      <h1 className="h1">What do you want to do?</h1>
      <div className="choices" role="radiogroup" aria-label="Task">
        <Choice title="Pay a team" text="You are the employer. Invite workers and run payday." selected={st.task === "pay"} onSelect={() => save({ ...st, task: "pay" })} testid="task-pay" />
        <Choice title="Get paid" text="A demo company hires you. Sign, get paid, withdraw." selected={st.task === "paid"} onSelect={() => save({ ...st, task: "paid" })} testid="task-paid" />
      </div>
      <h2 className="h2">Which account?</h2>
      <div className="choices" role="radiogroup" aria-label="Account">
        <Choice title="My wallet" text="You approve every step. The results are in your own account." selected={st.account === "wallet"} onSelect={() => save({ ...st, account: "wallet" })} testid="acct-wallet" />
        <Choice title="Temporary account" text="Nothing to install. This page makes the accounts for you." selected={st.account === "temp"} onSelect={() => save({ ...st, account: "temp" })} testid="acct-temp" />
      </div>
      <Panel
        job={job}
        testid="start"
        foot={<span data-testid="measured">{st.account === "temp" ? `Test money only. With temporary accounts, ${st.task === "pay" ? `a payroll from start to paid took ${MEASURED.tempPayroll}` : `getting paid took ${MEASURED.getPaid}`} in our tests.` : "Test money only. Your wallet asks you to approve each step."}</span>}
        action={<Btn onClick={go} loading={!!job.busy} wallet={st.account === "wallet"} testid="start-go">{label}</Btn>}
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

export function PayrollPage({ path }: { path: string }) {
  const book = useBook();
  void path;
  if (book && ![NEW.contracts.factory, NEW_CIRCLE?.contracts.factory].includes(book.factory)) return <OldDeployment />;
  if (book?.visitor === "temp") return <TempGetPaid />;
  if (book?.mode === "temp") return <TempPayroll />;
  if (book?.mode === "wallet") return <WalletPayroll task={book.task} onExit={() => { setBook(null); remove("session", KEY); }} />;
  return <Start />;
}
