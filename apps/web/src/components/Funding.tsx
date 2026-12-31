// "Pay from": Stellar, or an EVM testnet over Circle CCTP V2. A reload at any point continues from what
// the chains say: nothing is burned, delivered or funded twice.
import { useEffect, useState } from "react";
import { FUNDING_CHAINS, VaultClient, type Rpc } from "@payday/core";
import { getBook, updateBook, useBook } from "../lib/book.ts";
import { useActors } from "../lib/actors.tsx";
import { getRpc } from "../lib/rpc.ts";
import type { Job } from "../lib/job.ts";
import { checkVault, commitFunding, dep, fundFromBalance, openRun, unit, type Who } from "../lib/engine.ts";
import { FeeWentUp, burnFromEvm, chainByDomain, confirmBurn, deliver, findBurn, quote, quoteAsShown, type Quote } from "../lib/crosschain.ts";
import { Skel, money, monthName } from "./kit.tsx";

export type Source = { kind: "stellar" } | { kind: "evm"; domain: number; fast: boolean };

const secs = (s?: number) => (s === undefined ? "not measured" : s < 90 ? `about ${s} seconds` : `about ${Math.round(s / 60)} minutes`);

const begun = (f: ReturnType<typeof useBook>) => typeof f?.funding?.source === "number" && (!!f.funding.burnTx || !!f.funding.burning);

/** What is left to do for a transfer this tab started. It funds the month it was sent for. */
export async function resume(rpc: Rpc, shown: number, fee: Who, step: (s: string) => void): Promise<void> {
  const f = getBook()!.funding!;
  const vault = getBook()!.company!.vault;
  const month = f.month ?? shown;
  const chain = chainByDomain(f.source as number)!;
  if (!f.burnTx && f.burning) {
    step(`Checking ${chain.name} for the transfer…`);
    const burn = await findBurn(chain, f.burning, vault);
    if (!burn) {
      // Never sent: the person sends it again with the button.
      updateBook((b) => (b.funding = { source: f.source, fast: f.fast, month: f.month }));
      throw new Error("The transfer was not sent before the page reloaded. Nothing was sent: press the button to send it.");
    }
    updateBook((b) => (b.funding = { ...b.funding!, burnTx: burn }));
  }
  await confirmBurn(chain, vault, step);
  if (!getBook()!.funding?.mintTx) await deliver(rpc, fee, step);
  step("Locking the money that arrived…");
  await waitAndFund(rpc, fee, month, step);
  // Another month's transfer is finished: this month starts its own.
  if (month !== shown) updateBook((b) => (b.funding = undefined));
}

export interface EvmFunding {
  chain?: ReturnType<typeof chainByDomain>;
  q: { amount: bigint; fee: bigint; secs?: number } | null;
  qErr: string | null;
  /** A transfer this tab started and did not finish. */
  started: boolean;
  /** The month that transfer pays for, when it is not the one on the page. */
  otherMonth?: number;
  pay: () => Promise<boolean>;
  cont: () => Promise<boolean>;
}

/** The cross-chain transfer for the Money panel: its quote, and its steps run on the panel's job. */
export function useEvmFunding({ total, value, period, payBy, job }: { total: bigint; value: Source; period: number; payBy: () => number; job: Job }): EvmFunding {
  const book = useBook()!;
  const actors = useActors();
  const [q, setQ] = useState<Quote | null>(null);
  const [qErr, setQErr] = useState<string | null>(null);
  const chain = value.kind === "evm" ? chainByDomain(value.domain) : typeof book.funding?.source === "number" ? chainByDomain(book.funding.source) : undefined;
  useEffect(() => {
    setQ(null);
    setQErr(null);
    if (value.kind !== "evm" || !chain || !book.company) return;
    let live = true;
    quote(chain, book.company.vault, total, value.fast).then(
      (r) => live && setQ(r),
      (e) => live && setQErr(String((e as Error).message)),
    );
    return () => {
      live = false;
    };
  }, [value.kind, chain, value.kind === "evm" && value.fast, total, book.company]);
  const started = begun(book);
  const otherMonth = started && book.funding?.month && book.funding.month !== period ? book.funding.month : undefined;
  const cont = () => job.run("Continuing the transfer…", async (step) => {
    const rpc = await getRpc();
    await resume(rpc, period, await actors.fee(rpc), step);
  }, { long: true, key: `fund:${book.company!.vault}` });
  const pay = async () => {
    if (value.kind !== "evm" || !chain || !q) return false;
    const emp = actors.employer();
    const vault = book.company!.vault;
    return job.run("Opening the month…", async (step) => {
      const rpc = await getRpc();
      // "Try again" after the burn goes on with it.
      if (!begun(getBook())) {
        try {
          await checkVault(rpc, actors.employerKeys()!);
          await quoteAsShown(q, chain, vault, total, value.fast);
          await openRun(rpc, emp!, period, payBy());
          step("Committing the exact total…");
          await commitFunding(rpc, emp!, period);
          await checkVault(rpc, actors.employerKeys()!);
          await burnFromEvm(chain, await quoteAsShown(q, chain, vault, total, value.fast), vault, total, period, step);
        } catch (e) {
          if (e instanceof FeeWentUp) setQ(e.quote);
          throw e;
        }
      }
      await resume(rpc, period, await actors.fee(rpc), step);
    }, { long: true, key: `fund:${book.company!.vault}` });
  };
  // Continue a transfer this tab started (after a reload too).
  useEffect(() => {
    // One for another month goes on only when the person says so.
    if (started && !otherMonth && !job.busy && !job.problem) void cont();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return { chain, q, qErr, started, otherMonth, pay, cont };
}

/** "Pay from" and, for another chain, the quote. The button and progress are the Money panel's. */
export function FundingSource({ value, onChange, temp, evm, busy }: { value: Source; onChange: (s: Source) => void; temp: boolean; evm: EvmFunding; busy: boolean }) {
  const usdc = !!dep().underlying_asset;
  const { chain, q, qErr, started, otherMonth } = evm;
  if (temp || !usdc) {
    return (
      <div>
        <label className="lbl" htmlFor="pay-from">Pay from</label>
        <select id="pay-from" className="inp" value="stellar" onChange={() => undefined} data-testid="pay-from">
          <option value="stellar">Stellar (test dollars)</option>
        </select>
        <p className="soft small">{temp ? "Temporary accounts use test dollars. USDC from another chain needs a Stellar wallet and an EVM browser wallet." : "This payroll uses test dollars. Create it with Circle testnet USDC to pay from another chain."}</p>
      </div>
    );
  }
  return (
    <div className="funding">
      <label className="lbl" htmlFor="pay-from">Pay from</label>
      <select
        id="pay-from"
        className="inp"
        data-testid="pay-from"
        value={started && chain ? String(chain.domain) : value.kind === "stellar" ? "stellar" : String(value.domain)}
        disabled={busy || started}
        onChange={(e) => {
          if (e.target.value === "stellar") return onChange({ kind: "stellar" });
          const c = chainByDomain(Number(e.target.value))!;
          onChange({ kind: "evm", domain: c.domain, fast: c.fast });
        }}
      >
        <option value="stellar">Stellar (USDC in your wallet)</option>
        {FUNDING_CHAINS.map((c) => <option key={c.domain} value={c.domain}>{c.name}</option>)}
      </select>
      {chain && (value.kind === "evm" || started) && (
        <>
          <dl className="kv">
            <dt>You send</dt><dd><b>{q ? `${money(q.amount, 6)} USDC` : started ? "Sent" : qErr ? "—" : <Skel w={90} />}</b></dd>
            <dt>Transfer fee</dt><dd><b>{q ? `${money(q.fee, 6)} USDC` : started || qErr ? "—" : <Skel w={70} />}</b></dd>
            <dt>Arrives in</dt><dd><b>{q ? secs(q.secs) : started ? secs(chain.fast ? chain.fastSecs : chain.standardSecs) : qErr ? "—" : <Skel w={110} />}</b></dd>
          </dl>
          <p className="soft small">{otherMonth ? <b data-testid="other-month">{`This transfer was sent for ${monthName(otherMonth)}: it pays that month, not this one.`}</b> : qErr ? <span className="err">{qErr}</span> : !chain.fast ? `${chain.name} has standard transfers only: no fee, but it waits for ${chain.name} finality.` : "\u00a0"}</p>
          {chain.fast && !chain.fastOnly && (
            <label className="small"><input type="checkbox" checked={value.kind === "evm" && !value.fast} disabled={busy || started} onChange={(e) => value.kind === "evm" && onChange({ ...value, fast: !e.target.checked })} /> Use a standard transfer instead (no fee, can take 20 minutes or more)</label>
          )}
          <p className="soft small" data-testid="approvals">2 approvals in your Stellar wallet (open the month, commit the total) and up to 2 in your EVM wallet (approve the exact amount, send). Delivery and locking use the page's fee account.</p>
        </>
      )}
    </div>
  );
}

async function waitAndFund(rpc: Rpc, fee: Parameters<typeof fundFromBalance>[1], period: number, step: (s: string) => void) {
  const vc = new VaultClient(rpc, getBook()!.company!.vault);
  for (let i = 0; i < 36; i++) {
    // Funded already (an earlier attempt went through): done.
    if ((await vc.run(period)).status !== 0) return;
    try {
      await fundFromBalance(rpc, fee, period);
      return;
    } catch (e) {
      if (!/#34\b/.test(String((e as Error).message))) throw e;
      step("Waiting for the money to show in the vault…");
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
  throw new Error("the USDC has not arrived in the vault yet; press Continue later");
}

export const UNIT_TEXT = () => unit();
