// Payroll with the visitor's own wallet. First the hidden-amount keys (one
// message, signed twice), then: Pay a team (the wallet is the employer), or
// Get paid (a demo company run by this page hires the wallet).
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { FactoryClient, VaultClient, confidentialAccount, type Rpc } from "@payday/core";
import { Keypair } from "@stellar/stellar-sdk";
import type { KeyPair } from "stellar-confidential-token-sdk";
import { NEW, NEW_CIRCLE } from "../../config.ts";
import { getRpc } from "../../lib/rpc.ts";
import { savedTeam, setBook, updateBook, useBook, type Book } from "../../lib/book.ts";
import { ActorsProvider, type Actors } from "../../lib/actors.tsx";
import { useConnection, walletSigner, type Connection } from "../../lib/wallet.ts";
import { SIGN_WARNING } from "../../lib/keys.ts";
import { KeysRefused, checkExistingAccount, createKeys, heldKeys } from "../../lib/wallet-keys.ts";
import { fundWithFriendbot } from "../../lib/cheat.ts";
import { useJob } from "../../lib/job.ts";
import { C, ensureFeeAccount, joinVault, signOffer, tempWho, workerOffers, type OfferView, type Who } from "../../lib/engine.ts";
import { newAccountKeys } from "@payday/core";
import { randomScalar } from "stellar-confidential-token-sdk";
import { runDemoCompany, type DemoProgress } from "../../lib/demo-company.ts";
import { Btn, Panel, PayrollHead, Wait } from "../../components/kit.tsx";
import { ProblemBox, useTitle } from "../../components/ui.tsx";
import { EmployerView } from "./Employer.tsx";
import { MyPay, OfferCard } from "./Worker.tsx";
import type { WalletKeys } from "../../lib/keys.ts";

/** Wallet actors: the wallet signs only what needs its permission. */
function walletActors(c: Connection, keys: WalletKeys): Actors {
  const me: Who = { address: c.address, signer: walletSigner(c), label: "you" };
  return {
    mode: "wallet",
    wallet: true,
    employer: () => me,
    employerKeys: () => ({ vault: (v) => keys.vault(v), companyAuditor: (v) => keys.companyAuditor(v) }),
    worker: () => null,
    workerKeys: async () => null,
    fee: (rpc) => ensureFeeAccount(rpc),
    companyKeys: async () => ({ salt: await keys.companySalt(0), vaultKeys: (v) => keys.vault(v), auditor: (v) => keys.companyAuditor(v) }),
    blindFor: (v, w) => keys.agreementBlind(v, w),
  };
}

/** Explains the key message, then asks for it twice. */
function KeysGate({ c, token, onKeys }: { c: Connection; token: string; onKeys: (k: WalletKeys) => void }) {
  const job = useJob();
  const [refused, setRefused] = useState<string | null>(null);
  useEffect(() => {
    const k = heldKeys(c.address, token);
    if (k) onKeys(k);
  }, [c.address, token, onKeys]);
  if (!c.signsMessages) {
    return <Panel title="This wallet can't make private payday keys"><p className="soft">{c.walletName} cannot sign messages. Use a temporary account, or a wallet that can.</p></Panel>;
  }
  return (
    <Panel
      title="Create your private payday keys"
      testid="keys-gate"
      foot={<b>{SIGN_WARNING}</b>}
      action={<Btn onClick={() => job.run("Waiting for your wallet…", async (step) => {
        try {
          step("Approve the message in your wallet (1 of 2)…");
          onKeys(await createKeys(c, token));
        } catch (e) {
          if (e instanceof KeysRefused) setRefused(e.message);
          else throw e;
        }
      })} disabled={!!job.busy} testid="create-keys">Create my keys</Btn>}
    >
      <p className="soft">Your wallet signs one fixed message, twice the first time, so the page can check that it always makes the same keys. The keys hide amounts and open your salary. They stay in this page's memory and are never stored or sent.</p>
      <p className="soft small" data-testid="approvals">{localStorage.getItem(`payday.keycheck.${c.address}.${token}`) === "same" ? "1 approval in your wallet: the key message." : "2 approvals in your wallet the first time: the same message, twice."}</p>
      {refused && <p className="err" role="alert" data-testid="keys-refused">{refused}</p>}
      {job.busy && <Wait text={job.busy} />}
      {job.problem && <ProblemBox p={job.problem} />}
    </Panel>
  );
}

/** Pay a team, step 1: the currency (it fixes the token the keys are made for). */
function CurrencyChoice({ c }: { c: Connection }) {
  const [choice, setChoice] = useState<"usdc" | "ptd">(NEW_CIRCLE ? "usdc" : "ptd");
  return (
    <Panel title="Pay salaries in" testid="currency" action={<Btn onClick={() => setBook(newWalletBook(c.address, "pay", (choice === "usdc" && NEW_CIRCLE ? NEW_CIRCLE : NEW).contracts.factory))} testid="currency-go">Continue</Btn>}>
      <fieldset className="radios">
        <legend className="vh">Currency</legend>
        {NEW_CIRCLE && <label><input type="radio" name="cur" checked={choice === "usdc"} onChange={() => setChoice("usdc")} /> Circle testnet USDC: from your wallet, or from another chain</label>}
        <label><input type="radio" name="cur" checked={choice === "ptd"} onChange={() => setChoice("ptd")} /> Test dollars from this demo's faucet</label>
      </fieldset>
    </Panel>
  );
}

/** Pay a team, step 3: find the wallet's company from its keys, or create one. */
function WalletEmployer({ c, keys }: { c: Connection; keys: WalletKeys }) {
  const book = useBook()!;
  const job = useJob();
  const [looked, setLooked] = useState(false);
  useEffect(() => {
    if (book.company || looked) return;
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
  if (job.busy) return <Wait text={job.busy} />;
  if (job.problem) return <ProblemBox p={job.problem} />;
  return <EmployerView />;
}

export function newWalletBook(address: string, task: Book["task"], factory: string, company?: Book["company"]): Book {
  return { version: 2, mode: "wallet", task, factory, employer: { address }, workers: [], team: [], activity: [], ...(company ? { company } : {}) };
}

// ---- Get paid ------------------------------------------------------------

/** A demo company run by this page hires the wallet with two temporary workers and pays them. */
function WalletGetPaid({ c, keys }: { c: Connection; keys: WalletKeys }) {
  const me: Who = useMemo(() => ({ address: c.address, signer: walletSigner(c), label: "you" }), [c]);
  const [acct, setAcct] = useState<{ keys: KeyPair; auditor: bigint } | null>(null);
  useEffect(() => {
    void Promise.all([keys.account(), keys.auditor()]).then(([k, a]) => setAcct({ keys: k, auditor: a }));
  }, [keys]);
  return <GetPaid me={me} acct={acct} wallet={keys} />;
}

/** Get paid with a temporary account: the visitor is a temporary account this page makes. */
export function TempGetPaid() {
  const [v, setV] = useState<{ me: Who; acct: { keys: KeyPair; auditor: bigint } } | null>(null);
  useEffect(() => {
    let raw = sessionStorage.getItem("payday.visitor.v1");
    if (!raw) {
      const kp = Keypair.random();
      raw = JSON.stringify({ secret: kp.secret(), root: randomScalar().toString(16), auditor: randomScalar().toString(16) });
      sessionStorage.setItem("payday.visitor.v1", raw);
    }
    const x = JSON.parse(raw) as { secret: string; root: string; auditor: string };
    setV({ me: tempWho(x.secret, "you"), acct: { keys: newAccountKeys(NEW.contracts.token, BigInt("0x" + x.root)), auditor: BigInt("0x" + x.auditor) } });
  }, []);
  if (!v) return <Wait text="Making your temporary account…" />;
  return (
    <div className="wrap">
      <PayrollHead title="Get paid" sub="With a temporary account" />
      <GetPaid me={v.me} acct={v.acct} />
    </div>
  );
}

/** A demo company run by this page hires the visitor (wallet or temporary account) and pays them. */
function GetPaid({ me, acct, wallet }: { me: Who; acct: { keys: KeyPair; auditor: bigint } | null; wallet?: WalletKeys }) {
  const job = useJob();
  const book = useBook();
  const [progress, setProgress] = useState<DemoProgress | null>(null);
  const [offer, setOffer] = useState<OfferView | null>(null);
  const c = { address: me.address };
  const keys = wallet;
  useTitle("Get paid");

  async function start() {
    await job.run("Getting test XLM…", async (step) => {
      const rpc = await getRpc();
      if ((await rpc.xlmBalance(c.address)) === null) {
        step("Your account has no test XLM. Funding it from friendbot…");
        await fundWithFriendbot(rpc, c.address);
      }
      if (keys) await checkExistingAccount(rpc, C().token, c.address, keys);
      await runDemoCompany(rpc, {
        visitor: me,
        tempVisitor: !wallet,
        joinVisitor: async (vault, invite) => {
          const registered = await confidentialAccount(rpc, C().token, c.address).then(() => true, () => false);
          if (registered) {
            await rpc.send(me.signer, new VaultClient(rpc, vault).requestJoinOp(c.address, invite), "request_join");
          } else {
            step("Approve joining in your wallet (one approval)…");
            await joinVault(rpc, me, acct!.keys, acct!.auditor, vault, invite);
          }
        },
        onProgress: setProgress,
        step,
      });
    });
  }

  useEffect(() => {
    if (!book?.company || !acct) return;
    let live = true;
    const load = () => getRpc().then((rpc) => workerOffers(rpc, book.company!.vault, c.address, acct.keys)).then((o) => live && setOffer(o.find((x) => x.status === 0 || x.status === 1) ?? null), () => undefined);
    void load();
    const t = setInterval(load, 5000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [book?.company, acct, c.address]);

  if (!book?.company) {
    return (
      <Panel title="Get hired by a demo company" testid="get-paid" foot="The page runs the company with temporary accounts. You use your own wallet." action={<Btn onClick={start} disabled={!!job.busy || !acct} testid="get-paid-go">Start</Btn>}>
        <p className="soft">A demo company invites your wallet and two temporary workers, offers each a salary, sets payday a few minutes ahead and pays everyone. You withdraw to your own account at the end.</p>
        <p className="soft small" data-testid="approvals">Approvals in your wallet: join (1), sign your salary (1), withdraw (1 or 2).</p>
        {job.busy && <Wait text={job.busy} />}
        {job.problem && <ProblemBox p={job.problem} />}
      </Panel>
    );
  }
  return (
    <>
      {progress && progress.stage !== "done" && <Wait text={progress.text} testid="demo-progress" />}
      {offer?.status === 0 && acct && (
        <OfferCard company={book.company.name} offer={offer} busy={!!job.busy} onSign={() => job.run("Signing…", async () => { await signOffer(await getRpc(), me, book.company!.vault, acct.keys, offer.id); })} onDecline={() => undefined} />
      )}
      {offer?.status === 1 && acct && (
        <MyPay who={me} keys={acct.keys} vault={book.company.vault} company={book.company.name} period={book.period} agreementId={offer.id} salary={offer.v !== undefined && offer.rA !== undefined ? { v: offer.v, rA: offer.rA } : undefined} others={[]} />
      )}
      {job.busy && <Wait text={job.busy} />}
      {job.problem && <ProblemBox p={job.problem} />}
    </>
  );
}

/** A wallet account with no test XLM can't pay fees: offer friendbot first. */
function FundGate({ address, children }: { address: string; children: ReactNode }) {
  const [funded, setFunded] = useState<boolean | null>(null);
  const job = useJob();
  useEffect(() => {
    let live = true;
    getRpc().then((r) => r.xlmBalance(address)).then((b) => live && setFunded(b !== null), () => live && setFunded(true));
    return () => {
      live = false;
    };
  }, [address]);
  if (funded === null) return <Wait text="Reading your account from Stellar testnet…" />;
  if (funded) return <>{children}</>;
  return (
    <Panel title="Your account has no test XLM" testid="fund-gate" foot="Test XLM pays network fees on testnet. It has no value." action={<Btn onClick={() => job.run("Asking friendbot…", async () => { await fundWithFriendbot(await getRpc(), address); setFunded(true); })} disabled={!!job.busy} testid="friendbot">Get test XLM</Btn>}>
      <p className="soft">Stellar testnet's friendbot can fund {address.slice(0, 4)}…{address.slice(-4)} for free.</p>
      {job.busy && <Wait text={job.busy} />}
      {job.problem && <ProblemBox p={job.problem} />}
    </Panel>
  );
}

export function WalletPayroll({ task, onExit }: { task: Book["task"]; onExit: () => void }) {
  const c = useConnection();
  const [keys, setKeys] = useState<WalletKeys | null>(null);
  const book = useBook();
  const token = (book?.factory && book.factory === NEW_CIRCLE?.contracts.factory ? NEW_CIRCLE! : NEW).contracts.token;
  const actors = useMemo(() => (c && keys ? walletActors(c, keys) : null), [c, keys]);
  if (!c) {
    return (
      <div className="wrap">
        <PayrollHead title="Your wallet is not connected" />
        <p className="soft">Connect it again to go on. Nothing was lost: the payroll is on chain, and your keys come from your wallet.</p>
        <Btn kind="link" onClick={onExit}>Back</Btn>
      </div>
    );
  }
  return (
    <div className="wrap">
      <PayrollHead title={task === "pay" ? "Pay a team" : "Get paid"} sub={`With your wallet, ${c.address.slice(0, 4)}…${c.address.slice(-4)}`} />
      <FundGate address={c.address}>
        {task === "pay" && !book ? <CurrencyChoice c={c} /> : !keys ? <KeysGate c={c} token={token} onKeys={setKeys} /> : <ActorsProvider actors={actors!}>{task === "pay" ? <WalletEmployer c={c} keys={keys} /> : <WalletGetPaid c={c} keys={keys} />}</ActorsProvider>}
      </FundGate>
    </div>
  );
}

export { Keypair, tempWho, updateBook };
export type { Rpc };
