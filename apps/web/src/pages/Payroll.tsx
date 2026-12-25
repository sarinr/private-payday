// Payroll: the start screen, then the employer, worker or auditor view.
import { useState } from "react";
import { useBook, setBook } from "../lib/book.ts";
import { NEW, NEW_CIRCLE } from "../config.ts";
import { useConnection } from "../lib/wallet.ts";
import { useView, workerIndex } from "../lib/view.ts";
import { getRpc } from "../lib/rpc.ts";
import { newTempBook } from "../lib/engine.ts";
import { explain, type Problem } from "../lib/errors.ts";
import { Btn, Choice, Wait } from "../components/kit.tsx";
import { ProblemBox, useTitle } from "../components/ui.tsx";
import { WalletDialog } from "../components/WalletDialog.tsx";
import { EmployerView } from "./payroll/Employer.tsx";
import { WorkerView } from "./payroll/Worker.tsx";
import { AuditorView } from "./payroll/Auditor.tsx";
import { TempGetPaid, WalletPayroll } from "./payroll/WalletPayroll.tsx";

type Task = "pay" | "paid";
type Account = "wallet" | "temp";

function Start() {
  useTitle("Start a payroll");
  const conn = useConnection();
  const [task, setTask] = useState<Task>("pay");
  const [account, setAccount] = useState<Account>("wallet");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<Problem | null>(null);
  const [dialog, setDialog] = useState(false);
  const [walletGo, setWalletGo] = useState<Task | null>(null);

  const [tempPaid, setTempPaid] = useState(false);
  if (walletGo && conn) return <WalletPayroll task={walletGo} onExit={() => setWalletGo(null)} />;
  if (tempPaid) return <TempGetPaid />;

  async function go() {
    setError(null);
    if (account === "wallet") {
      if (conn) setWalletGo(task);
      else setDialog(true);
      return;
    }
    if (task === "paid") return setTempPaid(true);
    try {
      await newTempBook(await getRpc(), task, 3, setBusy);
    } catch (e) {
      setError(explain(e));
    } finally {
      setBusy(null);
    }
  }
  return (
    <div className="wrap narrow">
      <h1 className="h1">What do you want to do?</h1>
      <div className="choices" role="radiogroup" aria-label="Task">
        <Choice title="Pay a team" text="You are the employer. Invite workers and run payday." selected={task === "pay"} onSelect={() => setTask("pay")} testid="task-pay" />
        <Choice title="Get paid" text="A demo company hires you. Sign, get paid, withdraw." selected={task === "paid"} onSelect={() => setTask("paid")} testid="task-paid" />
      </div>
      <h2 className="h2">Which account?</h2>
      <div className="choices" role="radiogroup" aria-label="Account">
        <Choice title="My wallet" text="You approve every step. The results are in your own account." selected={account === "wallet"} onSelect={() => setAccount("wallet")} testid="acct-wallet" />
        <Choice title="Temporary account" text="Nothing to install. This page makes the accounts for you." selected={account === "temp"} onSelect={() => setAccount("temp")} testid="acct-temp" />
      </div>
      {busy ? (
        <Wait text={busy} />
      ) : (
        <div className="row">
          <Btn onClick={go} testid="start-go">{account === "wallet" ? (conn ? "Continue with my wallet" : "Connect wallet") : "Make temporary accounts"}</Btn>
          <span className="soft">Test money only.</span>
        </div>
      )}
      {error && <ProblemBox p={error} />}
      {dialog && <WalletDialog onClose={() => setDialog(false)} onConnected={() => setWalletGo(task)} />}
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
  if (book?.mode === "wallet") return <WalletPayroll task={book.task} onExit={() => setBook(null)} />;
  return <Start />;
}
