import { useCallback, useEffect, useState } from "react";
import {
  VaultClient,
  confidentialAccount,
  decryptForAuditor,
  fetchRunEvents,
  formatAmount,
  incomingPayments,
  parseBackup,
  paymentsOpen,
  smallTeamWarning,
  type IncomingPayment,
  type Item,
  type Run,
} from "@payday/core";
import { scValToNative, xdr } from "@stellar/stellar-sdk";
import { DEPLOYMENT, accountLink, contractLink, txLink } from "../config.ts";
import { getRpc } from "../lib/rpc.ts";
import { navigate } from "../lib/router.ts";
import { download, getWallets, setWallets, updateWallets, useWallets, type Wallets } from "../lib/session.ts";
import {
  PERIOD_NOW,
  acceptOffer,
  createCompany,
  createGuestWallets,
  declineOffer,
  fundRun,
  offerSalary,
  openRun,
  workerKeys,
  payEveryone,
  workerOffers,
  type OfferView,
  type PayStatus,
} from "../lib/actions.ts";
import { proverInfo } from "../prover/client.ts";

const C = DEPLOYMENT.contracts;
const ASSET = { symbol: "PTD", decimals: 7 };
const short = (s: string) => `${s.slice(0, 6)}…${s.slice(-4)}`;
const units = (s: string) => {
  // "3250" or "3250.5" test dollars → smallest unit (7 decimals), rounded to a multiple of 10.
  const [w = "0", f = ""] = s.trim().split(".");
  const v = BigInt(w || "0") * 10_000_000n + BigInt((f + "0000000").slice(0, 7));
  return (v / 10n) * 10n;
};

function useBusy() {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async (label: string, f: () => Promise<unknown>) => {
    setBusy(label);
    setError(null);
    try {
      await f();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }, []);
  return { busy, error, run, progress: setBusy };
}

function Status({ busy, error }: { busy: string | null; error: string | null }) {
  return (
    <>
      {busy && <p className="loading" data-testid="busy">{busy}</p>}
      {error && <p className="error" data-testid="error">{error}</p>}
    </>
  );
}

function GuestSetup() {
  const { busy, error, run, progress } = useBusy();
  const [threads, setThreads] = useState<string>("");
  useEffect(() => {
    proverInfo().then((i) => setThreads(i.isolated ? `${i.threads} threads` : "one thread (slower: this page is not cross-origin isolated)"));
  }, []);
  return (
    <div className="panel">
      <h2>Try it as employer and workers</h2>
      <p>One click creates temporary test wallets: one employer and three workers, funded with free testnet money by Stellar's friendbot. No wallet extension needed.</p>
      <p className="warn"><b>Testnet only.</b> These wallets live in this browser tab and disappear when you close it. Never send real money to them.</p>
      <button onClick={() => run("Starting…", async () => createGuestWallets(await getRpc(), 3, progress))} disabled={busy !== null} data-testid="create-guests">
        Create guest wallets
      </button>
      <Status busy={busy} error={error} />
      {threads && <p className="hint">Proofs are made in your browser with {threads}.</p>}
      <BackupLoad />
    </div>
  );
}

function BackupLoad() {
  const [error, setError] = useState<string | null>(null);
  return (
    <p className="hint">
      Or load a wallet backup:{" "}
      <input
        type="file"
        accept="application/json"
        data-testid="load-backup"
        onChange={async (e) => {
          setError(null);
          const f = e.target.files?.[0];
          if (!f) return;
          try {
            const b = parseBackup(await f.text()) as unknown as { wallets?: Wallets };
            if (!b.wallets) throw new Error("this backup has no guest wallets in it");
            setWallets(b.wallets);
          } catch (err) {
            setError((err as Error).message);
          }
        }}
      />
      {error && <span className="error"> {error}</span>}
    </p>
  );
}

/** The full guest state as a backup file. RPC keeps events for about 7 days; this file does not expire. */
function backupText(w: Wallets): string {
  return JSON.stringify({ kind: "payday-wallet-backup", version: 1, network: DEPLOYMENT.network.passphrase, createdAt: new Date().toISOString(), role: "employer", wallets: w }, null, 2);
}

function EmployerPanel({ w }: { w: Wallets }) {
  const { busy, error, run, progress } = useBusy();
  const co = w.company;
  const [name, setName] = useState("Guest Co");
  const [salaries, setSalaries] = useState(["3250", "4100", "5000"]);
  const [items, setItems] = useState<Item[] | null>(null);
  const [runInfo, setRunInfo] = useState<Run | null>(null);
  const [pay, setPay] = useState<PayStatus[]>([]);
  const [statuses, setStatuses] = useState<Record<number, number>>({});

  const refresh = useCallback(async () => {
    if (!co) return;
    const rpc = await getRpc();
    const vc = new VaultClient(rpc, co.vault);
    const st: Record<number, number> = {};
    for (const a of co.agreements) st[a.id] = (await vc.agreement(a.id)).status;
    setStatuses(st);
    if (co.period) {
      setRunInfo(await vc.run(co.period).catch(() => null));
      setItems(await vc.items(co.period).catch(() => null));
    }
  }, [co]);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  if (!co) {
    return (
      <div className="panel" data-testid="employer">
        <h2>Employer: create your company</h2>
        <p>Creates a payroll vault on testnet. The vault's key is made in your browser and leaves it only in the backup file you download.</p>
        <label>Company name <input value={name} onChange={(e) => setName(e.target.value)} /></label>{" "}
        <button onClick={() => run("Creating the company (makes a proof in your browser)…", async () => createCompany(await getRpc(), name))} disabled={busy !== null} data-testid="create-company">Create company</button>
        <Status busy={busy} error={error} />
      </div>
    );
  }

  const accepted = co.agreements.filter((a) => statuses[a.id] === 1);
  const unpaid = items?.filter((i) => i.status === 0).length ?? 0;
  const warn = smallTeamWarning(w.workers.length);
  return (
    <div className="panel" data-testid="employer">
      <h2>Employer: {co.name}</h2>
      <p className="hint">Vault <a href={contractLink(co.vault)} target="_blank" rel="noreferrer">{short(co.vault)}</a></p>

      <h3>1. Back up the vault key</h3>
      <p>Without this file, money locked in the vault could be lost for good. Keep it private: it holds the vault key and the hidden salaries.</p>
      <button
        className={co.backupDownloaded ? "secondary" : ""}
        data-testid="download-backup"
        onClick={() => {
          download(`payday-backup-${co.vault.slice(0, 8)}.json`, backupText(getWallets()!));
          updateWallets((x) => {
            x.company!.backupDownloaded = true;
          });
        }}
      >
        {co.backupDownloaded ? "Download the backup again" : "Download vault key backup"}
      </button>

      <h3>2. Offer hidden salaries</h3>
      {warn !== "none" && <p className="warn">With fewer than 5 workers, the public payroll total can help others guess individual salaries.</p>}
      <table className="workers">
        <thead><tr><th>Worker</th><th>Salary (PTD)</th><th>Status</th></tr></thead>
        <tbody>
          {w.workers.map((wk, i) => {
            const a = co.agreements.find((x) => x.workerIndex === i);
            const st = a ? (["offered", "accepted", "declined", "withdrawn", "ended"][statuses[a.id] ?? 0] ?? "?") : null;
            return (
              <tr key={wk.address}>
                <td>Worker {i + 1} <a href={accountLink(wk.address)} target="_blank" rel="noreferrer">{short(wk.address)}</a></td>
                <td>{a ? formatAmount(BigInt(a.v), ASSET) : <input value={salaries[i]} onChange={(e) => setSalaries((s) => s.map((x, j) => (j === i ? e.target.value : x)))} size={8} data-testid={`salary-${i}`} />}</td>
                <td>
                  {st ?? (
                    <button disabled={busy !== null || !wk.registered} data-testid={`offer-${i}`} onClick={() => run(`Sealing and offering a hidden salary to worker ${i + 1}…`, async () => { await offerSalary(await getRpc(), i, units(salaries[i]!)); await refresh(); })}>Offer</button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <button className="secondary" onClick={() => refresh()} disabled={busy !== null} data-testid="refresh">Refresh</button>

      <h3>3. Open the run for {co.period ?? PERIOD_NOW}</h3>
      {!co.period ? (
        <button disabled={busy !== null || accepted.length === 0} data-testid="open-run" onClick={() => run("Opening the run (the contract builds the roster)…", async () => { await openRun(await getRpc()); await refresh(); })}>
          Open run ({accepted.length} accepted)
        </button>
      ) : (
        <p>Run {co.period}: {runInfo ? ["open", "cancelled", "funded", "settled", "closed, incomplete"][runInfo.status] : "…"}, {runInfo?.roster_len ?? "?"} on the roster.</p>
      )}

      <h3>4. Fund the run</h3>
      {runInfo?.status === 0 && (
        <>
          {!co.backupDownloaded && <p className="warn">Download the vault key backup first (step 1).</p>}
          <button disabled={busy !== null || !co.backupDownloaded} data-testid="fund-run" onClick={() => run("Funding…", async () => { await fundRun(await getRpc(), progress); await refresh(); })}>
            Fund with exactly the sum of the hidden salaries
          </button>
        </>
      )}
      {runInfo && runInfo.status >= 2 && <p>Fully funded: {formatAmount(BigInt(runInfo.total), ASSET)} (this total is public).</p>}

      <h3>5. Pay everyone</h3>
      {runInfo?.status === 2 && (
        <button disabled={busy !== null} data-testid="pay-everyone" onClick={() => run("Paying…", async () => { await payEveryone(await getRpc(), setPay); await refresh(); })}>
          Pay everyone{unpaid ? ` (${unpaid} unpaid)` : ""}
        </button>
      )}
      {pay.length > 0 && (
        <ol data-testid="pay-progress">
          {pay.map((p) => (
            <li key={p.agreementId}>
              Agreement #{p.agreementId} ({short(p.worker)}): {p.status}
              {p.tx && <> — <a href={txLink(p.tx)} target="_blank" rel="noreferrer">transaction</a></>}
              {p.error && <span className="error"> {p.error}</span>}
            </li>
          ))}
        </ol>
      )}
      {runInfo?.status === 3 && co.period && (
        <p>
          Every worker is paid.{" "}
          <a href={`/verify/${co.vault}/${co.period}`} data-testid="verify-link" onClick={(e) => { e.preventDefault(); navigate(`/verify/${co.vault}/${co.period}`); }}>
            Verify this run
          </a>
        </p>
      )}
      <Status busy={busy} error={error} />
    </div>
  );
}

function WorkerPanel({ w, index }: { w: Wallets; index: number }) {
  const wk = w.workers[index]!;
  const vault = w.company?.vault;
  const { busy, error, run } = useBusy();
  const [offers, setOffers] = useState<OfferView[] | null>(null);
  const [payments, setPayments] = useState<IncomingPayment[] | null>(null);
  const [balanceOk, setBalanceOk] = useState<boolean | null>(null);

  const refresh = useCallback(async () => {
    if (!vault) return;
    const rpc = await getRpc();
    setOffers(await workerOffers(rpc, vault, wk));
    const events = await fetchRunEvents(rpc, vault, C.token);
    const pays = incomingPayments(events, C.token, wk.address, workerKeys(wk).vk);
    setPayments(pays);
    const acct = await confidentialAccount(rpc, C.token, wk.address);
    setBalanceOk(paymentsOpen(pays, acct.receiving));
  }, [vault, wk]);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <div className="panel" data-testid={`worker-${index}`}>
      <h2>Worker {index + 1}</h2>
      <p className="hint">Account <a href={accountLink(wk.address)} target="_blank" rel="noreferrer">{short(wk.address)}</a>, {wk.registered ? "registered on the confidential token" : "not registered yet"}</p>
      {!vault && <p>No company yet. Switch to the employer to create one and offer you a salary.</p>}
      {offers && offers.length === 0 && vault && <p>No offers yet.</p>}
      {offers?.map((o) => (
        <div key={o.id} className="offer" data-testid={`offer-card-${o.id}`}>
          <h3>Agreement #{o.id}, from {o.start}</h3>
          {o.review.ok ? (
            <p>Your hidden salary: <b data-testid="salary">{formatAmount(o.review.v, ASSET)}</b>. Only you and the employer can open these sealed terms; payments to you can also be read by the company's auditor and by this demo's default worker auditor.</p>
          ) : (
            <p className="error" data-testid="refused">Do not accept: {o.review.reason}.</p>
          )}
          {o.status === 0 ? (
            <>
              <button disabled={busy !== null || !o.review.ok} data-testid={`accept-${o.id}`} onClick={() => run("Accepting (you sign the exact hidden salary)…", async () => { await acceptOffer(await getRpc(), vault!, wk, o.id); await refresh(); })}>Accept</button>{" "}
              <button className="secondary" disabled={busy !== null} onClick={() => run("Declining…", async () => { await declineOffer(await getRpc(), vault!, wk, o.id); await refresh(); })}>Decline</button>
            </>
          ) : (
            <p>Status: {["offered", "accepted", "declined", "withdrawn", "ended"][o.status]}</p>
          )}
        </div>
      ))}
      <h3>Payments</h3>
      {payments === null ? <p className="loading">Reading payments…</p> : payments.length === 0 ? <p>None yet.</p> : (
        <ul data-testid="payments">
          {payments.map((p) => (
            <li key={p.txHash}>{formatAmount(p.amount, ASSET)} from {short(p.from)} — <a href={txLink(p.txHash)} target="_blank" rel="noreferrer">transaction</a></li>
          ))}
        </ul>
      )}
      {payments && payments.length > 0 && (
        <p data-testid="balance">
          Received: {formatAmount(payments.reduce((s, p) => s + p.amount, 0n), ASSET)}{" "}
          {balanceOk ? "(matches your confidential balance on chain)" : balanceOk === false ? "(does not match your balance on chain: some payments may be older than RPC keeps; load a backup)" : ""}
        </p>
      )}
      <button className="secondary" onClick={() => refresh()} disabled={busy !== null}>Refresh</button>
      <Status busy={busy} error={error} />
    </div>
  );
}

function AuditorPanel({ w }: { w: Wallets }) {
  const co = w.company;
  const [key, setKey] = useState(co?.auditorSecret ?? "");
  const [vault, setVault] = useState(co?.vault ?? "");
  const [period, setPeriod] = useState(String(co?.period ?? PERIOD_NOW));
  const [rows, setRows] = useState<{ agreementId: number | null; worker: string; amount: bigint; tx: string }[] | null>(null);
  const [total, setTotal] = useState<{ run: bigint; sum: bigint } | null>(null);
  const { busy, error, run } = useBusy();

  async function load() {
    const rpc = await getRpc();
    const vc = new VaultClient(rpc, vault);
    const r = await vc.run(Number(period));
    const events = await fetchRunEvents(rpc, vault, C.token);
    const settledTx = new Map<string, number>();
    for (const e of events) {
      if (e.contractId !== vault) continue;
      const t = e.topics.map((x) => scValToNative(xdr.ScVal.fromXDR(x, "base64")));
      if (t[0] === "item_settled" && Number(t[1]) === Number(period)) settledTx.set(e.txHash, Number(t[2]));
    }
    const audited = decryptForAuditor(events.filter((e) => settledTx.has(e.txHash)), vault, C.token, BigInt("0x" + key.replace(/^0x/, "")));
    const out = audited.map((a) => ({ agreementId: settledTx.get(a.txHash) ?? null, worker: a.to, amount: a.amount, tx: a.txHash }));
    setRows(out);
    setTotal({ run: BigInt(r.total), sum: out.reduce((s, x) => s + x.amount, 0n) });
  }

  return (
    <div className="panel" data-testid="auditor">
      <h2>Auditor</h2>
      <p>The company's auditor key reads every payment the vault made. It cannot move money.</p>
      <label>Auditor key <input type="password" value={key} onChange={(e) => setKey(e.target.value)} size={30} autoComplete="off" /></label>{" "}
      <label>Vault <input value={vault} onChange={(e) => setVault(e.target.value)} size={20} /></label>{" "}
      <label>Period <input value={period} onChange={(e) => setPeriod(e.target.value)} size={7} /></label>{" "}
      <button disabled={busy !== null || !key || !vault} data-testid="audit" onClick={() => run("Decrypting payments…", load)}>Show amounts</button>
      {rows && (
        <>
          <table className="workers" data-testid="audit-table">
            <thead><tr><th>Agreement</th><th>Worker</th><th>Amount</th><th>Transaction</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.tx}><td>#{r.agreementId}</td><td>{short(r.worker)}</td><td>{formatAmount(r.amount, ASSET)}</td><td><a href={txLink(r.tx)} target="_blank" rel="noreferrer">link</a></td></tr>
              ))}
            </tbody>
          </table>
          {total && (
            <p data-testid="audit-total">
              Sum of payments {formatAmount(total.sum, ASSET)}; run total {formatAmount(total.run, ASSET)}: {total.sum === total.run ? "they match" : "THEY DO NOT MATCH"}.
            </p>
          )}
          <button
            className="secondary"
            data-testid="export-csv"
            onClick={() =>
              download(
                `payday-audit-${vault.slice(0, 8)}-${period}.csv`,
                ["agreement_id,worker,amount_units,amount,transaction", ...rows.map((r) => `${r.agreementId},${r.worker},${r.amount},${formatAmount(r.amount, { ...ASSET, symbol: "" })},${r.tx}`)].join("\n") + "\n",
                "text/csv",
              )
            }
          >
            Export CSV
          </button>
        </>
      )}
      <Status busy={busy} error={error} />
    </div>
  );
}

export function GuestPage() {
  const w = useWallets();
  const [role, setRole] = useState<string>("employer");
  if (!w) return <GuestSetup />;
  const tabs = [["employer", "Employer"], ...w.workers.map((_, i) => [`worker-${i}`, `Worker ${i + 1}`]), ["auditor", "Auditor"]] as const;
  return (
    <section className="guest">
      <p className="warn"><b>Testnet only.</b> Temporary guest wallets, kept in this browser tab. Switch roles below.</p>
      <nav className="tabs" data-testid="roles">
        {tabs.map(([id, label]) => (
          <button key={id} className={role === id ? "" : "secondary"} onClick={() => setRole(id)} data-testid={`role-${id}`}>{label}</button>
        ))}
      </nav>
      {role === "employer" && <EmployerPanel w={w} />}
      {role.startsWith("worker-") && <WorkerPanel w={w} index={Number(role.split("-")[1])} />}
      {role === "auditor" && <AuditorPanel w={w} />}
      <div className="panel">
        <h3>Wallet backup</h3>
        <p className="hint">Stellar RPC keeps events for about 7 days. To read older payments later, download a backup now and load it then. It holds secrets: keep it private.</p>
        <button className="secondary" onClick={() => download("payday-guest-wallets.json", backupText(w))} data-testid="download-wallets">Download wallet backup</button>{" "}
        <button className="secondary" onClick={() => { if (confirm("Forget these guest wallets in this tab?")) setWallets(null); }}>Forget guest wallets</button>
      </div>
    </section>
  );
}
