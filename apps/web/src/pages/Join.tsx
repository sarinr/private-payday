// An invite link, /join#v=<vault>&i=<invite id>: only the vault and a random id. The worker joins,
// then a wallet goes on in the employee dashboard; a temporary account stays here, also after a reload.
import { useEffect, useMemo, useRef, useState } from "react";
import { Keypair } from "@stellar/stellar-sdk";
import { VaultClient, hex, keypairSigner, newAccountKeys, toBytes32 } from "@payday/core";
import { randomScalar, type KeyPair } from "stellar-confidential-token-sdk";
import { getRpc } from "../lib/rpc.ts";
import { useJob } from "../lib/job.ts";
import { parseInvite, rememberInvite } from "../lib/roles.ts";
import { companyInfo, factoryOf, noteCompany, noteLast } from "../lib/use-roles.ts";
import { navigate } from "../lib/router.ts";
import { readJson, write } from "../lib/store.ts";
import { fundWithFriendbot } from "../lib/cheat.ts";
import { connectWallet, getConnection, useConnection, walletSigner } from "../lib/wallet.ts";
import { SIGN_WARNING } from "../lib/keys.ts";
import { checkExistingAccount, createKeys } from "../lib/wallet-keys.ts";
import { agreementsOf, currentOffer, depOf, declineOfferAs, joinVault, signOffer, workerOffers, type OfferView, type Who } from "../lib/engine.ts";
import { Btn, Empty, Loading, Panel, Skel, SkelLines } from "../components/kit.tsx";
import { useTitle } from "../components/ui.tsx";
import { isJoinerOf, isPayBackup, notForHere, openBackup, type Joiner } from "../lib/backup.ts";
import { keepPut } from "../lib/keep.ts";
import { MyPay, OfferCard, OfferSkeleton, jobOf, payLabel } from "./payroll/Worker.tsx";

const KEY = "payday.joiner.v1";
const hexToBytes = (h: string) => Uint8Array.from(h.match(/../g)!.map((x) => parseInt(x, 16)));
const big = (h: string) => BigInt("0x" + h);

/** A temporary account's backup for this vault, checked whole before anything of it is kept. */
export async function joinerBackup(raw: string, vault: string, token: string): Promise<{ j: Joiner; label: string; data: unknown }> {
  const b = await openBackup(raw, null, null);
  const { joiner: x, ...more } = b.extra ?? {};
  if (!isJoinerOf(x, vault) || Object.keys(more).length || x.address !== b.account || b.label !== payLabel(token, x.address) || !isPayBackup(b.data)) throw notForHere();
  const { secret, address, root, auditor, joined } = x;
  return { j: { vault, secret, address, root, auditor, joined }, label: b.label, data: b.data };
}

function toDashboard(address: string, vault: string, factory: string) {
  noteCompany(address, "employee", { vault, factory });
  noteLast(address, "employee");
  navigate("/employee", true);
}

/** The join screen's size, for the first load. */
function JoinSkeleton() {
  return (
    <Loading>
      <h1 className="h1"><Skel w="70%" h="0.9em" /></h1>
      <section className="panel">
        <div className="panel-body"><SkelLines n={2} /></div>
        <div className="panel-foot"><div className="panel-note"><Skel w="60%" /></div><Skel w={190} h={52} /></div>
      </section>
    </Loading>
  );
}

export function JoinPage() {
  useTitle("Join a payroll");
  const inv = useMemo(() => parseInvite(location.hash), []);
  const conn = useConnection();
  const job = useJob("join");
  const offerJob = useJob("offer");
  const [company, setCompany] = useState<{ name: string; token: string; factory: string } | null>(null);
  const [me, setMe] = useState<{ who: Who; keys: KeyPair } | null>(null);
  const [checked, setChecked] = useState(false);
  // Stellar did not answer, so nothing is known about this invite yet.
  const [unread, setUnread] = useState(false);
  const [reads, setReads] = useState(0);
  const [offer, setOffer] = useState<OfferView | null | undefined>(undefined);
  // The offer's state is public: shown without the key message.
  const [pub, setPub] = useState<{ id: number; status: number } | null | undefined>(undefined);
  const [which, setWhich] = useState<"wallet" | "temp" | null>(null);
  const [tick, setTick] = useState(0);
  const restore = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!inv) return;
    (async () => {
      // Only a current factory takes joins.
      const factory = await factoryOf(inv.vault);
      if (!factory) {
        setChecked(true);
        return setCompany({ name: "This company", token: "", factory: "" });
      }
      rememberInvite(inv);
      const c = await companyInfo(inv.vault);
      setCompany({ name: c.name, token: c.token, factory });
    })().catch(() => setUnread(true));
  }, [inv, reads]);

  // Who this page is after a reload: a temporary account from this tab, or a wallet that already joined.
  useEffect(() => {
    if (!inv || !company?.token) return;
    let live = true;
    (async () => {
      const j = readJson<Joiner>("session", KEY);
      if (j?.vault === inv.vault && j.joined) {
        const kp = Keypair.fromSecret(j.secret);
        if (live) setMe({ who: { address: kp.publicKey(), signer: keypairSigner(kp), label: "you" }, keys: newAccountKeys(company.token, big(j.root)) });
      } else if (conn && conn.status !== "missing") {
        const rpc = await getRpc();
        const vc = new VaultClient(rpc, inv.vault);
        const asked = await vc.joins(hexToBytes(inv.invite));
        const joined = asked.includes(conn.address) || (await agreementsOf(rpc, inv.vault, conn.address)).length > 0;
        if (live && joined) return toDashboard(conn.address, inv.vault, company.factory);
      }
      if (live) setChecked(true);
    })().catch(() => live && setUnread(true));
    return () => {
      live = false;
    };
  }, [inv, company, conn, reads]);

  useEffect(() => {
    if (!me || !inv) return;
    let live = true;
    const load = () => getRpc().then((rpc) => agreementsOf(rpc, inv.vault, me.who.address)).then((o) => live && setPub(currentOffer(o)), () => undefined);
    void load();
    const t = setInterval(load, 5000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [me, inv, tick]);

  useEffect(() => {
    if (!me?.keys || !inv) return;
    let live = true;
    const load = () => getRpc().then((rpc) => workerOffers(rpc, inv.vault, me.who.address, me.keys)).then((o) => live && setOffer(currentOffer(o)), () => undefined);
    void load();
    const t = setInterval(load, 5000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [me, inv, tick]);

  if (!inv) return <div className="wrap"><h1 className="h1">This invite link is not complete</h1><p className="soft">Ask the employer to copy it again.</p></div>;
  if (unread) {
    return (
      <div className="wrap join">
        <h1 className="h1">Join a payroll</h1>
        <Panel title="Stellar testnet did not answer" testid="join-unread" foot="Your invite is not lost." action={<Btn onClick={() => { setUnread(false); setReads((n) => n + 1); }} testid="join-reread">Try again</Btn>}>
          <p className="soft">The page couldn't read this invite's company.</p>
        </Panel>
      </div>
    );
  }
  if (!company || !checked) return <div className="wrap"><JoinSkeleton /></div>;
  const known = !!company.factory;
  // The invited company fixes the token: never the payroll this tab may also have open.
  const d = depOf(company.factory);

  async function joinWithWallet() {
    setWhich("wallet");
    await job.run("Waiting for your wallet…", async (step) => {
      const c = getConnection() ?? (await connectWallet());
      const rpc = await getRpc();
      const who: Who = { address: c.address, signer: walletSigner(c), label: "you" };
      // Joined before, in another browser: the dashboard asks for the keys only if there is something to open.
      const mine = await agreementsOf(rpc, inv!.vault, c.address);
      if (mine.length || (await new VaultClient(rpc, inv!.vault).joins(hexToBytes(inv!.invite))).includes(c.address)) {
        return toDashboard(c.address, inv!.vault, company!.factory);
      }
      step("Approve the key message in your wallet…");
      const wk = await createKeys(c, company!.token, rpc);
      if ((await rpc.xlmBalance(c.address)) === null) {
        step("Your account has no test XLM. Getting some from friendbot…");
        await fundWithFriendbot(rpc, c.address);
      }
      const keys = await wk.account();
      // Joined already (before a reload, in a browser that could not keep the connection): nothing to send.
      const vc = new VaultClient(rpc, inv!.vault);
      const asked = await vc.joins(hexToBytes(inv!.invite));
      if (asked.includes(c.address) || mine.length) {
        return toDashboard(c.address, inv!.vault, company!.factory);
      }
      // Refuses an account registered with other keys; otherwise registers if needed and asks to join (once).
      await checkExistingAccount(rpc, company!.token, c.address, wk);
      step("Approve joining in your wallet…");
      await joinVault(rpc, who, keys, await wk.auditor(), inv!.vault, hexToBytes(inv!.invite), company!.factory);
      toDashboard(c.address, inv!.vault, company!.factory);
    }, { long: true });
  }

  async function joinTemp() {
    setWhich("temp");
    await job.run("Making a temporary account…", async (step) => {
      const rpc = await getRpc();
      // Progress is kept: a retry reuses the same temporary account.
      let j = readJson<Joiner>("session", KEY);
      if (!j || j.vault !== inv!.vault) {
        const kp = Keypair.random();
        j = { vault: inv!.vault, secret: kp.secret(), address: kp.publicKey(), root: hex(toBytes32(randomScalar())), auditor: hex(toBytes32(randomScalar())), joined: false };
        write("session", KEY, JSON.stringify(j));
      }
      if ((await rpc.xlmBalance(j.address)) === null) await fundWithFriendbot(rpc, j.address);
      const kp = Keypair.fromSecret(j.secret);
      const who: Who = { address: j.address, signer: keypairSigner(kp), label: "you" };
      const keys = newAccountKeys(company!.token, big(j.root));
      step("Joining…");
      await joinVault(rpc, who, keys, big(j.auditor), inv!.vault, hexToBytes(inv!.invite), company!.factory);
      write("session", KEY, JSON.stringify({ ...j, joined: true }));
      setMe({ who, keys });
    }, { long: true });
  }

  /** A temporary account's backup: its test keys and balance state, for this invite's vault. */
  async function loadTempBackup(f: File) {
    await job.run("Loading the backup…", async () => {
      const { j, label, data } = await joinerBackup(await f.text(), inv!.vault, company!.token);
      write("session", KEY, JSON.stringify(j));
      await keepPut(label, data, null);
      const kp = Keypair.fromSecret(j.secret);
      setMe({ who: { address: kp.publicKey(), signer: keypairSigner(kp), label: "you" }, keys: newAccountKeys(company!.token, big(j.root)) });
    });
  }

  if (!me) {
    return (
      <div className="wrap join">
        <h1 className="h1">{company.name} invited you to its payroll</h1>
        <Panel
          testid="join-panel"
          job={job}
          foot={!known ? <span className="err" data-testid="unknown-vault">This vault is not from a factory this page can join. Ask the employer for a new invite.</span> : conn ? SIGN_WARNING : "Test money only. Nothing to install with a temporary account."}
          action={
            <div className="row">
              <Btn kind="quiet" onClick={joinTemp} loading={which === "temp" && !!job.busy} disabled={!!job.busy || !known} testid="join-temp">Use a temporary account</Btn>
              <Btn onClick={joinWithWallet} loading={which === "wallet" && !!job.busy} disabled={!!job.busy || !known} wallet testid="join-wallet">Join with my wallet</Btn>
            </div>
          }
        >
          <p className="lead soft">Join first. Then {company.name} can send you a private salary offer.</p>
          <p className="soft small">With a wallet: one key message (twice the first time) and one approval to join.</p>
          <p className="small">Joined before with a temporary account? <Btn kind="link" onClick={() => restore.current?.click()} testid="join-load-backup">Load its backup</Btn></p>
          <input ref={restore} type="file" accept="application/json,.json" className="vh" tabIndex={-1} aria-hidden="true" data-testid="join-backup-file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void loadTempBackup(f); }} />
        </Panel>
      </div>
    );
  }
  // Keys are asked for only when there is something to open: an offer, or pay after signing.
  const view = pub === undefined || (pub && pub.status !== 2 && offer?.id !== pub.id) ? "loading" : !pub ? "waiting" : pub.status === 2 ? "declined" : pub.status === 0 ? "offer" : "pay";
  return (
    <div className="wrap pay-area">
      {view === "loading" ? (
        <><h1 className="h1">{company.name}</h1><OfferSkeleton /></>
      ) : view === "waiting" ? (
        <>
          <h1 className="h1">You asked to join {company.name}</h1>
          <Empty title="Waiting for the offer" text="The employer sees your address and decides whether to send you an offer. This page checks every few seconds." />
          <div data-testid="join-waiting" />
        </>
      ) : view === "declined" ? (
        <>
          <h1 className="h1">You declined the offer from {company.name}</h1>
          <Empty title="Nothing more to do" text="The employer sees that you declined. Nothing was paid. If they send a new offer, it appears here." />
          <div data-testid="declined-offer" />
        </>
      ) : view === "offer" ? (
        <>
          <h1 className="h1">Your offer from {company.name}</h1>
          <OfferCard
            d={d}
            company={company.name}
            offer={offer!}
            job={offerJob}
            onSign={() => void offerJob.run("Signing…", async () => { await signOffer(await getRpc(), me.who, inv.vault, me.keys, offer!.id); setTick((n) => n + 1); })}
            onDecline={() => void offerJob.run("Declining…", async () => { await declineOfferAs(await getRpc(), me.who, inv.vault, offer!.id); setTick((n) => n + 1); })}
          />
        </>
      ) : (
        <>
          <h1 className="h1">My pay</h1>
          <MyPay d={d} who={me.who} keys={me.keys} jobs={[jobOf(inv.vault, company.name, offer)]} others={[]} backupExtra={{ joiner: readJson<Joiner>("session", KEY) }} />
        </>
      )}
    </div>
  );
}
