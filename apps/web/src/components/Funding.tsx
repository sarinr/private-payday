// "Pay from": Stellar first, then the EVM testnets Circle CCTP V2 reaches.
// Fast transfers where a chain supports them; standard only after the user
// sees the time and chooses it. Linea offers fast only.
import { useEffect, useState } from "react";
import { FUNDING_CHAINS } from "@payday/core";
import { getBook, useBook } from "../lib/book.ts";
import { useActors } from "../lib/actors.tsx";
import { getRpc } from "../lib/rpc.ts";
import { useJob } from "../lib/job.ts";
import { commitFunding, dep, fundFromBalance, openRun, unit } from "../lib/engine.ts";
import { burnFromEvm, chainByDomain, deliver, quote } from "../lib/crosschain.ts";
import { Btn, Wait, money } from "./kit.tsx";
import { ProblemBox } from "./ui.tsx";

export type Source = { kind: "stellar" } | { kind: "evm"; domain: number; fast: boolean };

const secs = (s?: number) => (s === undefined ? "not measured" : s < 90 ? `about ${s} seconds` : `about ${Math.round(s / 60)} minutes`);

export function FundingSource({ total, value, onChange, temp, period, payBy }: { total: bigint; value: Source; onChange: (s: Source) => void; temp: boolean; period: number; payBy: () => number }) {
  const book = useBook()!;
  const actors = useActors();
  const job = useJob();
  const usdc = !!dep().underlying_asset;
  const [q, setQ] = useState<{ amount: bigint; fee: bigint; secs?: number } | null>(null);
  const [qErr, setQErr] = useState<string | null>(null);
  const chain = value.kind === "evm" ? chainByDomain(value.domain) : undefined;

  useEffect(() => {
    setQ(null);
    setQErr(null);
    if (value.kind !== "evm" || !chain || !book.company) return;
    quote(chain, book.company.vault, total, value.fast).then(
      (r) => setQ({ amount: r.amount, fee: r.fee, secs: r.secs }),
      (e) => setQErr(String((e as Error).message)),
    );
  }, [value.kind, chain, value.kind === "evm" && value.fast, total, book.company]);

  // Resume a transfer that was burned but not delivered or not locked.
  useEffect(() => {
    const f = book.funding;
    if (f?.burnTx && typeof f.source === "number" && !job.busy && !job.problem) void continueFunding();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function continueFunding() {
    await job.run("Continuing the transfer…", async (step) => {
      const rpc = await getRpc();
      const fee = await actors.fee(rpc);
      if (!getBook()!.funding?.mintTx) await deliver(rpc, fee, step);
      step("Locking the money that arrived…");
      await waitAndFund(rpc, fee, period, step);
    });
  }

  async function payFromEvm() {
    if (value.kind !== "evm" || !chain) return;
    const emp = actors.employer();
    await job.run("Opening the month…", async (step) => {
      const rpc = await getRpc();
      await openRun(rpc, emp!, period, payBy());
      step("Committing the exact total…");
      await commitFunding(rpc, emp!, period);
      const plan = await quote(chain, book.company!.vault, total, value.fast);
      await burnFromEvm(chain, plan, book.company!.vault, total, step);
      const fee = await actors.fee(rpc);
      await deliver(rpc, fee, step);
      await waitAndFund(rpc, fee, period, step);
    });
  }

  if (temp || !usdc) {
    return (
      <div>
        <label className="lbl" htmlFor="pay-from">Pay from</label>
        <select id="pay-from" className="inp" value="stellar" onChange={() => undefined} data-testid="pay-from">
          <option value="stellar">Stellar (test dollars)</option>
        </select>
        <p className="soft small">{temp ? "Temporary accounts use test dollars. USDC from another chain needs a Stellar wallet or an EVM browser wallet." : "This payroll uses test dollars. Create it with Circle testnet USDC to pay from another chain."}</p>
      </div>
    );
  }
  return (
    <div>
      <label className="lbl" htmlFor="pay-from">Pay from</label>
      <select
        id="pay-from"
        className="inp"
        data-testid="pay-from"
        value={value.kind === "stellar" ? "stellar" : String(value.domain)}
        onChange={(e) => {
          if (e.target.value === "stellar") return onChange({ kind: "stellar" });
          const c = chainByDomain(Number(e.target.value))!;
          onChange({ kind: "evm", domain: c.domain, fast: c.fast });
        }}
      >
        <option value="stellar">Stellar (USDC in your wallet)</option>
        {FUNDING_CHAINS.map((c) => <option key={c.domain} value={c.domain}>{c.name}</option>)}
      </select>
      {value.kind === "evm" && chain && (
        <>
          <dl className="kv">
            <dt>You send</dt><dd><b>{q ? `${money(q.amount, 6)} USDC` : "…"}</b></dd>
            <dt>Transfer fee</dt><dd><b>{q ? `${money(q.fee, 6)} USDC` : "…"}</b></dd>
            <dt>Arrives in</dt><dd><b>{q ? secs(q.secs) : "…"}</b></dd>
          </dl>
          {!chain.fast && <p className="soft small">{chain.name} has standard transfers only: no fee, but it waits for {chain.name} finality.</p>}
          {chain.fast && !chain.fastOnly && (
            <label className="small"><input type="checkbox" checked={!value.fast} onChange={(e) => onChange({ ...value, fast: !e.target.checked })} /> Use a standard transfer instead (no fee, can take 20 minutes or more)</label>
          )}
          {qErr && <p className="err">{qErr}</p>}
          <p className="soft small" data-testid="approvals">2 approvals in your Stellar wallet (open the month, commit the total) and 2 in your EVM wallet (approve the exact amount, send). Delivery and locking use the page's fee account.</p>
          <Btn onClick={payFromEvm} disabled={!q || !!job.busy} testid="pay-evm">Lock {money(total)} {unit()} from {chain.name}</Btn>
        </>
      )}
      {book.funding?.burnTx && !job.busy && job.problem && <Btn kind="quiet" onClick={continueFunding}>Continue the transfer</Btn>}
      {job.busy && <Wait text={job.busy} />}
      {job.problem && <ProblemBox p={job.problem} />}
    </div>
  );
}

async function waitAndFund(rpc: Awaited<ReturnType<typeof getRpc>>, fee: Parameters<typeof fundFromBalance>[1], period: number, step: (s: string) => void) {
  for (let i = 0; i < 24; i++) {
    try {
      await fundFromBalance(rpc, fee, period);
      return;
    } catch (e) {
      if (!/#34/.test(String((e as Error).message))) throw e;
      step("Waiting for the money to show in the vault…");
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
  throw new Error("the money has not arrived in the vault yet; press Continue later");
}

export const UNIT_TEXT = () => unit();
