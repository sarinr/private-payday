// Payroll with the person's own wallet, and "Get paid" by a demo company. The hidden-amount keys come from one
// key message and stay in memory; after a reload the page asks once, only when a step needs them.
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { FactoryClient, VaultClient, newAccountKeys } from "@payday/core";
import { Keypair } from "@stellar/stellar-sdk";
import { randomScalar, type KeyPair } from "stellar-confidential-token-sdk";
import { NEW, NEW_CIRCLE } from "../../config.ts";
import { getRpc } from "../../lib/rpc.ts";
import { savedTeam, setBook, setSalarySaver, updateBook, useBook, type Book } from "../../lib/book.ts";
import { readJson, write } from "../../lib/store.ts";
import { ActorsProvider, useActors, type Actors } from "../../lib/actors.tsx";
import { useConnection, walletSigner, type Connection } from "../../lib/wallet.ts";
import { SIGN_WARNING, type WalletKeys } from "../../lib/keys.ts";
import { checkExistingAccount, createKeys, heldKeys, keysChecked, onKeys } from "../../lib/wallet-keys.ts";
import { loadSalaries, saveSalaries, type Salaries } from "../../lib/salary-store.ts";
import { fundWithFriendbot } from "../../lib/cheat.ts";
import { useJob, type Job } from "../../lib/job.ts";
import { flying, shared } from "../../lib/flight.ts";
import { explain } from "../../lib/errors.ts";
import { C, depOf, ensureFeeAccount, joinVault, setVaultKeeper, signOffer, tempWho, workerOffers, type OfferView, type VaultKept, type Who } from "../../lib/engine.ts";
import { keepGet, keepPut } from "../../lib/keep.ts";
import { syncRecords } from "../../lib/records.ts";
import { demoUnfinished, runDemoCompany } from "../../lib/demo-company.ts";
import { Btn, Panel, PayrollHead, SkelPanel } from "../../components/kit.tsx";
import { Go, useTitle } from "../../components/ui.tsx";
import { ConnectButton } from "../../components/Header.tsx";
import { EmployerView } from "./Employer.tsx";
import { MyPay, OfferCard, OfferSkeleton, jobOf } from "./Worker.tsx";

/** The wallet's keys for a token while they are in this page's memory. */
export function useHeldKeys(address: string | undefined, token: string): WalletKeys | null {
  const sub = useCallback((cb: () => void) => onKeys(cb), []);
  return useSyncExternalStore(sub, () => (address ? heldKeys(address, token) : null));
}

/** Wallet actors: the wallet signs only what needs its permission; keys may still be locked. */
function walletActors(c: Connection, keys: WalletKeys | null, unlock: () => void, unlockJob: Job): Actors {
  const me: Who = { address: c.address, signer: walletSigner(c), label: "you" };
  return {
    mode: "wallet",
    wallet: true,
    walletKeys: keys,
    locked: !keys,
    unlock,
    unlockJob,
    employer: () => me,
    employerKeys: () => (keys ? { vault: (v) => keys.vault(v), companyAuditor: (v) => keys.companyAuditor(v) } : null),
    worker: () => null,
    workerKeys: async () => null,
    fee: (rpc) => ensureFeeAccount(rpc),
    companyKeys: async () => {
      if (!keys) throw new Error("Unlock your payroll first.");
      return { salt: await keys.companySalt(0), vaultKeys: (v) => keys.vault(v), auditor: (v) => keys.companyAuditor(v) };
    },
    blindFor: keys ? (v, w) => keys.agreementBlind(v, w) : undefined,
  };
}

/** The first time a step needs keys, before any company exists: explains the key message. */
export function KeysGate({ c, token, job, onUnlock }: { c: Connection; token: string; job: Job; onUnlock: () => void }) {
  return (
    <Panel
      title="Create your private payday keys"
      testid="keys-gate"
      job={job}
      foot={<b>{SIGN_WARNING}</b>}
      action={<Btn onClick={onUnlock} loading={!!job.busy} wallet testid="create-keys">Create my keys</Btn>}
    >
      <p className="soft">Your wallet signs one fixed message, twice the first time, so the page can check that it always makes the same keys. The keys hide amounts and open your salary. They stay in this page's memory and are never stored or sent.</p>
      <p className="soft small" data-testid="approvals">{keysChecked(c.address, token) ? "1 approval in your wallet: the key message." : "2 approvals in your wallet the first time: the same message, twice."}</p>
    </Panel>
  );
}

/** Pay a team, step 1: the currency (it fixes the token the keys are made for). */
function CurrencyChoice({ c }: { c: Connection }) {
  const [choice, setChoice] = useState<"usdc" | "ptd">("usdc");
  return (
    <Panel title="Pay salaries in" testid="currency" foot="The currency can't change once the company exists." action={<Btn onClick={() => setBook(newWalletBook(c.address, (choice === "usdc" ? NEW_CIRCLE : NEW).contracts.factory))} testid="currency-go">Continue</Btn>}>
      <fieldset className="radios">
        <legend className="vh">Currency</legend>
        <label><input type="radio" name="cur" checked={choice === "usdc"} onChange={() => setChoice("usdc")} /> Circle testnet USDC: from your wallet, or from another chain</label>
        <label><input type="radio" name="cur" checked={choice === "ptd"} onChange={() => setChoice("ptd")} /> Test dollars from this demo's faucet</label>
      </fieldset>
    </Panel>
  );
}

/** Pay a team: find the wallet's company from its keys, or create one. */
function WalletEmployer({ c, keys, unlockJob, unlock, token }: { c: Connection; keys: WalletKeys | null; unlockJob: Job; unlock: () => void; token: string }) {
  const book = useBook()!;
  const job = useJob("find-company");
  const [looked, setLooked] = useState(!!book.company);
  useEffect(() => {
    if (book.company || looked || !keys) return;
    void job.run("Looking for your company…", async () => {
      const rpc = await getRpc();
      const f = new FactoryClient(rpc, book.factory);
      const vault = await f.vaultAddress(c.address, await keys.companySalt(0));
      if (await f.isCompany(vault)) {
        const co = await new VaultClient(rpc, vault).company();
        updateBook((b) => {
          b.company = { name: co.name, vault, auditorId: co.auditor_id };
          b.team = savedTeam(vault);
        });
      }
      setLooked(true);
    });
  }, [book.company, book.factory, looked, keys, c.address, job]);
  if (!book.company && !keys) return <KeysGate c={c} token={token} job={unlockJob} onUnlock={unlock} />;
  if (!book.company && !looked) return job.problem ? <Panel title="Your company" job={job} /> : <SkelPanel rows={2} />;
  return <EmployerView inner />;
}

export function newWalletBook(address: string, factory: string, company?: Book["company"], team: Book["team"] = []): Book {
  return { version: 2, mode: "wallet", task: "pay", factory, employer: { address }, workers: [], team, ...(company ? { company } : {}) };
}

// ---- Get paid ------------------------------------------------------------

/** Get paid with a temporary account: the visitor is a temporary account this page makes. */
export function TempGetPaid() {
  const v = useMemo(() => {
    let x = readJson<{ secret: string; root: string; auditor: string }>("session", "payday.visitor.v1");
    if (!x) {
      const kp = Keypair.random();
      x = { secret: kp.secret(), root: randomScalar().toString(16), auditor: randomScalar().toString(16) };
      write("session", "payday.visitor.v1", JSON.stringify(x));
    }
    return { me: tempWho(x.secret, "you"), acct: { keys: newAccountKeys(NEW.contracts.token, BigInt("0x" + x.root)), auditor: BigInt("0x" + x.auditor) } };
  }, []);
  return (
    <div className="wrap">
      <PayrollHead title="Get paid" sub="With a temporary account" />
      <GetPaid me={v.me} acct={v.acct} />
    </div>
  );
}

/** A demo company run by this page hires the visitor (wallet or temporary account) and pays them. */
function GetPaid({ me, acct, wallet, unlock, unlockJob }: { me: Who; acct: { keys: KeyPair; auditor: bigint } | null; wallet?: WalletKeys | null; unlock?: () => void; unlockJob?: Job }) {
  const job = useJob("get-paid");
  const offerJob = useJob("offer");
  const book = useBook();
  const [offer, setOffer] = useState<OfferView | null | undefined>(undefined);
  const temp = wallet === undefined;
  useTitle("Get paid");

  /** One demo company run per tab: a second start, or a remount, follows the run already going. */
  const start = useCallback(
    () =>
      job.run("Getting test XLM…", (step) => shared("demo-company", step, async (say) => {
        const rpc = await getRpc();
        if ((await rpc.xlmBalance(me.address)) === null) {
          say(temp ? "Getting test XLM for your temporary account…" : "Your account has no test XLM. Getting some from friendbot…");
          await fundWithFriendbot(rpc, me.address);
        }
        if (wallet) await checkExistingAccount(rpc, C().token, me.address, wallet);
        // The demo company needs nobody's decision and checks the chain before every stage,
        // so a step that failed safely (for example right after a reload) is simply run again.
        for (let attempt = 1; ; attempt++) {
          try {
            await runDemoCompany(rpc, {
              visitor: me,
              tempVisitor: temp,
              joinVisitor: async (vault, invite) => void (await joinVault(rpc, me, acct!.keys, acct!.auditor, vault, invite)),
              onProgress: () => undefined,
              step: say,
            });
            return;
          } catch (e) {
            // Payday passing during the signature (#14) is retried too: the next attempt pays the month the ordinary way.
            if (attempt >= 3 || (!explain(e).retry && !/#14\b/.test(String((e as Error).message)))) throw e;
            say("Stellar testnet was busy. Going on in a few seconds…");
            // A transaction whose result is unknown settles first, so nothing is sent twice.
            const u = (e as { unsettledTx?: { hash: string; until: number } }).unsettledTx;
            while (u && Math.floor(Date.now() / 1000) <= u.until + 10 && (await rpc.txStatus(u.hash).catch(() => "NOT_FOUND")) === "NOT_FOUND") await new Promise((r) => setTimeout(r, 4000));
            await new Promise((r) => setTimeout(r, 6000));
          }
        }
      }), { long: true, retry: true }),
    [job, me, wallet, acct, temp],
  );

  // After a reload or a remount: follow the run going in this tab, or continue the demo company where the chain is.
  const unfinished = !!book?.company && demoUnfinished();
  useEffect(() => {
    if ((flying("demo-company") || (unfinished && acct)) && !job.busy && !job.problem) void start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unfinished, !!acct]);

  useEffect(() => {
    if (!book?.company || !acct) return;
    let live = true;
    const load = () => getRpc().then((rpc) => workerOffers(rpc, book.company!.vault, me.address, acct.keys)).then((o) => live && setOffer(o.find((x) => x.status === 0 || x.status === 1) ?? null), () => undefined);
    void load();
    const t = setInterval(load, 4000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [book?.company, acct, me.address]);

  if (!book?.company) {
    return (
      <Panel title="Get hired by a demo company" testid="get-paid" job={job} foot={temp ? "The page runs the company and your temporary account. Test money only." : "The page runs the company with temporary accounts. You use your own wallet."} action={acct ? <Btn onClick={() => void start()} loading={!!job.busy} disabled={!!job.busy} wallet={!temp} testid="get-paid-go">Start</Btn> : <Btn onClick={unlock} loading={!!unlockJob?.busy} wallet testid="unlock">Unlock my pay</Btn>}>
        <p className="soft">A demo company invites you and two temporary workers, offers each a salary, sets payday right after it signs its plan, and pays everyone. You can withdraw at the end.</p>
        <p className="soft small" data-testid="approvals">{temp ? "Nothing to approve: this page signs for the temporary account." : "Approvals in your wallet: join (1), sign your salary (1), withdraw (1 or 2)."}</p>
      </Panel>
    );
  }
  const done = !!book.demo?.done;
  const checkLink = book.period ? `/verify/${book.company.vault}/${book.period}` : null;
  return (
    <>
      <Panel
        testid="demo-company"
        job={job}
        foot={<span data-testid="demo-progress">{done ? <>Everyone is paid. {checkLink && <Go to={checkLink} data-testid="check-link">Check this payroll</Go>}</> : "The demo company continues from where it was."}</span>}
        action={!done && !job.busy ? <Btn kind="quiet" onClick={() => void start()} testid="get-paid-continue">Continue</Btn> : undefined}
      >
        <p className="soft">Demo Studio, run by this page with temporary accounts.</p>
      </Panel>
      <div className="pay-area">
      {!acct ? (
        <MyPay who={me} keys={null} jobs={[jobOf(book.company.vault, book.company.name)]} others={[]} onUnlock={unlock} unlockJob={unlockJob} />
      ) : offer?.status === 0 ? (
        <OfferCard company={book.company.name} offer={offer} job={offerJob} temp={temp} onSign={() => void offerJob.run("Signing…", async () => { await signOffer(await getRpc(), me, book.company!.vault, acct.keys, offer.id); })} />
      ) : offer?.status === 1 ? (
        <MyPay who={me} keys={acct.keys} jobs={[jobOf(book.company.vault, book.company.name, offer)]} others={[]} wallet={wallet} />
      ) : (
        <OfferSkeleton />
      )}
      </div>
    </>
  );
}

/** A wallet account with no test XLM can't pay fees: offer friendbot first. */
export function FundGate({ address, children }: { address: string; children: ReactNode }) {
  const [funded, setFunded] = useState<boolean | null>(null);
  const job = useJob("fund-gate");
  useEffect(() => {
    let live = true;
    getRpc().then((r) => r.xlmBalance(address)).then((b) => live && setFunded(b !== null), () => live && setFunded(true));
    return () => {
      live = false;
    };
  }, [address]);
  if (funded === null) return <SkelPanel rows={2} />;
  if (funded) return <>{children}</>;
  return (
    <Panel title="Your account has no test XLM" testid="fund-gate" job={job} foot="Test XLM pays network fees on testnet. It has no value." action={<Btn onClick={() => void job.run("Asking friendbot…", async () => { await fundWithFriendbot(await getRpc(), address); setFunded(true); })} loading={!!job.busy} testid="friendbot">Get test XLM</Btn>}>
      <p className="soft">Stellar testnet's friendbot can fund {address.slice(0, 4)}…{address.slice(-4)} for free.</p>
    </Panel>
  );
}

/** The connected wallet's keys for one token, asked for only when a step needs them. */
export function useWalletSession(token: string) {
  const c = useConnection();
  const keys = useHeldKeys(c?.address, token);
  const unlockJob = useJob(`unlock:${token}`);
  const unlock = useCallback(() => {
    void unlockJob.run("Approve the key message in your wallet…", async () => {
      if (!c) throw new Error("Connect your wallet first.");
      await createKeys(c, token, await getRpc());
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c, token, unlockJob.run]);
  const [acct, setAcct] = useState<{ of: WalletKeys; keys: KeyPair; auditor: bigint } | null>(null);
  useEffect(() => {
    if (!keys) return setAcct(null);
    let live = true;
    void Promise.all([keys.account(), keys.auditor()]).then(([k, a]) => live && setAcct({ of: keys, keys: k, auditor: a }));
    return () => {
      live = false;
    };
  }, [keys]);
  const me: Who | null = useMemo(() => (c ? { address: c.address, signer: walletSigner(c), label: "you" } : null), [c]);
  // Never the account of keys that were just forgotten.
  return { c, keys, unlock, unlockJob, me, acct: keys && acct?.of === keys ? acct : null };
}

/** A wallet employer's salaries, vault state and payment records: opened with the keys, kept encrypted. */
function useEmployerStore(keys: WalletKeys | null, vault: string | undefined, token: string) {
  useEffect(() => {
    if (!keys || !vault) return;
    // The vault's opening, kept encrypted with a key from the wallet signature.
    setVaultKeeper({
      get: async (v) => (await keepGet<VaultKept>(`vault:${v}`, keys)) ?? { saved: null },
      put: (v, kept) => keepPut(`vault:${v}`, kept, keys),
    });
    let live = true;
    void loadSalaries(keys, vault).then((s) => {
      if (!live) return;
      if (Object.keys(s).length) {
        updateBook((b) => {
          for (const m of b.team) {
            const hit = m.agreementId !== undefined ? s[String(m.agreementId)] : undefined;
            if (hit && !m.v) Object.assign(m, hit);
          }
        });
      }
      setSalarySaver((b) => {
        const out: Salaries = {};
        for (const m of b.team) if (m.agreementId !== undefined && m.v && m.rA) out[String(m.agreementId)] = { v: m.v, rA: m.rA };
        if (Object.keys(out).length) void saveSalaries(keys, vault, out);
      });
    });
    // RPC keeps the payments' events for about 7 days: copied whenever the keys are here.
    const copy = () => void getRpc().then((rpc) => syncRecords(rpc, vault, token, keys)).catch(() => undefined);
    copy();
    const t = setInterval(copy, 5 * 60_000);
    return () => {
      live = false;
      clearInterval(t);
      setSalarySaver(null);
      setVaultKeeper(null);
    };
  }, [keys, vault, token]);
}

/** Everything the wallet employer's pages share, mounted once for the dashboard and the payroll. */
export function EmployerSession({ children }: { children: ReactNode }) {
  const book = useBook();
  const token = depOf(book?.factory).contracts.token;
  const { c, keys, unlock, unlockJob } = useWalletSession(token);
  useEmployerStore(keys, book?.company?.vault, token);
  const actors = useMemo(() => (c ? walletActors(c, keys, unlock, unlockJob) : null), [c, keys, unlock, unlockJob]);
  return actors ? <ActorsProvider actors={actors}>{children}</ActorsProvider> : null;
}

/** The step-by-step payroll of a wallet employer, from the currency to paid. */
export function WalletPay() {
  const c = useConnection()!;
  const book = useBook();
  const actors = useActors();
  // Once the company exists, its month is the page's only title (EmployerView has its own layout).
  if (book?.company) return <EmployerView />;
  return (
    <div className="wrap">
      <PayrollHead title="Create a company" sub={`With your wallet, ${c.address.slice(0, 4)}…${c.address.slice(-4)}`} />
      <FundGate address={c.address}>
        {!book ? <CurrencyChoice c={c} /> : <WalletEmployer c={c} keys={actors.walletKeys ?? null} unlockJob={actors.unlockJob!} unlock={actors.unlock!} token={depOf(book.factory).contracts.token} />}
      </FundGate>
    </div>
  );
}

/** The demo company pays the visitor's own wallet. */
export function WalletGetPaid({ onExit }: { onExit: () => void }) {
  const book = useBook();
  const { c, keys, unlock, unlockJob, me, acct } = useWalletSession(NEW.contracts.token);
  if (!c || !me) {
    return (
      <div className="wrap">
        <PayrollHead title="Your wallet is not connected" />
        <Panel foot="Nothing was lost: your pay is on chain, and your keys come from your wallet." action={<ConnectButton className="b b-main" label="Connect wallet" testid="reconnect" />}>
          <p className="soft">Connect it again to go on.</p>
          <p><Btn kind="link" onClick={onExit}>Start over</Btn></p>
        </Panel>
      </div>
    );
  }
  return (
    <div className="wrap">
      <PayrollHead title="Get paid" sub={`With your wallet, ${c.address.slice(0, 4)}…${c.address.slice(-4)}`} />
      <FundGate address={c.address}>
        {!book?.company && !keys ? <KeysGate c={c} token={NEW.contracts.token} job={unlockJob} onUnlock={unlock} /> : <GetPaid me={me} acct={acct} wallet={keys} unlock={unlock} unlockJob={unlockJob} />}
      </FundGate>
    </div>
  );
}
