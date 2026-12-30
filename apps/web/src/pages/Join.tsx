// An invite link, /join#v=<vault>&i=<invite id>: only the vault and a random id. The worker joins,
// signs or declines the offer; a reload keeps them where they were.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Keypair } from "@stellar/stellar-sdk";
import { FactoryClient, VaultClient, hex, keypairSigner, newAccountKeys, toBytes32 } from "@payday/core";
import { randomScalar, type KeyPair } from "stellar-confidential-token-sdk";
import { NEW, NEW_CIRCLE } from "../config.ts";
import { getRpc } from "../lib/rpc.ts";
import { useJob } from "../lib/job.ts";
import { readJson, write } from "../lib/store.ts";
import { fundWithFriendbot } from "../lib/cheat.ts";
import { connectWallet, getConnection, useConnection, walletSigner } from "../lib/wallet.ts";
import { SIGN_WARNING } from "../lib/keys.ts";
import { checkExistingAccount, createKeys, heldKeys, onKeys } from "../lib/wallet-keys.ts";
import { agreementsOf, currentOffer, depOf, declineOfferAs, joinVault, signOffer, workerOffers, type OfferView, type Who } from "../lib/engine.ts";
import { Btn, Empty, Loading, Panel, Skel, SkelLines } from "../components/kit.tsx";
import { useTitle } from "../components/ui.tsx";
import { readBackupFile } from "../components/Backup.tsx";
import { keepPut } from "../lib/keep.ts";
import { MyPay, OfferCard, OfferSkeleton } from "./payroll/Worker.tsx";

const KEY = "payday.joiner.v1";
const hexToBytes = (h: string) => Uint8Array.from(h.match(/../g)!.map((x) => parseInt(x, 16)));
const big = (h: string) => BigInt("0x" + h);

interface Joiner {
  vault: string;
  secret: string;
  address: string;
  root: string;
  auditor: string;
  joined: boolean;
}

function readInvite(): { vault: string; invite: string } | null {
  const q = new URLSearchParams(location.hash.slice(1));
  const vault = q.get("v") ?? "";
  const invite = q.get("i") ?? "";
  return /^C[A-Z2-7]{55}$/.test(vault) && /^[0-9a-f]{64}$/.test(invite) ? { vault, invite } : null;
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
  const inv = useMemo(readInvite, []);
  const conn = useConnection();
  const job = useJob("join");
  const offerJob = useJob("offer");
  const unlockJob = useJob("unlock");
  const [company, setCompany] = useState<{ name: string; token: string; factory: string } | null>(null);
  const [me, setMe] = useState<{ who: Who; keys: KeyPair | null; temp: boolean } | null>(null);
  const [checked, setChecked] = useState(false);
  const [offer, setOffer] = useState<OfferView | null | undefined>(undefined);
  // The offer's state is public: shown without the key message.
  const [pub, setPub] = useState<{ id: number; status: number } | null | undefined>(undefined);
  const [which, setWhich] = useState<"wallet" | "temp" | null>(null);
  const [tick, setTick] = useState(0);
  const restore = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!inv) return;
    (async () => {
      const rpc = await getRpc();
      const c = await new VaultClient(rpc, inv.vault).company();
      // Only a current factory takes joins.
      let factory = "";
      for (const d of [NEW, NEW_CIRCLE]) if (!factory && (await new FactoryClient(rpc, d.contracts.factory).isCompany(inv.vault).catch(() => false))) factory = d.contracts.factory;
      setCompany({ name: c.name, token: c.token, factory });
    })().catch(() => setCompany({ name: "This company", token: "", factory: "" }));
  }, [inv]);

  // Who this page is after a reload: a temporary account from this tab, or a wallet that already joined.
  useEffect(() => {
    if (!inv || !company?.token) return;
    let live = true;
    (async () => {
      const j = readJson<Joiner>("session", KEY);
      if (j?.vault === inv.vault && j.joined) {
        const kp = Keypair.fromSecret(j.secret);
        if (live) setMe({ who: { address: kp.publicKey(), signer: keypairSigner(kp), label: "you" }, keys: newAccountKeys(company.token, big(j.root)), temp: true });
      } else if (conn && conn.status !== "missing") {
        const rpc = await getRpc();
        const vc = new VaultClient(rpc, inv.vault);
        const asked = await vc.joins(hexToBytes(inv.invite)).catch(() => [] as string[]);
        const joined = asked.includes(conn.address) || (await agreementsOf(rpc, inv.vault, conn.address).catch(() => [])).length > 0;
        if (live && joined) setMe({ who: { address: conn.address, signer: walletSigner(conn), label: "you" }, keys: null, temp: false });
      }
      if (live) setChecked(true);
    })().catch(() => live && setChecked(true));
    return () => {
      live = false;
    };
  }, [inv, company, conn]);

  // Wallet keys made earlier in this page (or on Unlock).
  const pickUpKeys = useCallback(() => {
    if (!me || me.temp || me.keys || !company) return;
    const k = heldKeys(me.who.address, company.token);
    if (k) void k.account().then((keys) => setMe((m) => (m ? { ...m, keys } : m)));
  }, [me, company]);
  useEffect(() => {
    pickUpKeys();
    return onKeys(pickUpKeys);
  }, [pickUpKeys]);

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
    const load = () => getRpc().then((rpc) => workerOffers(rpc, inv.vault, me.who.address, me.keys!)).then((o) => live && setOffer(currentOffer(o)), () => undefined);
    void load();
    const t = setInterval(load, 5000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [me, inv, tick]);

  if (!inv) return <div className="wrap narrow"><h1 className="h1">This invite link is not complete</h1><p className="soft">Ask the employer to copy it again.</p></div>;
  if (!company || !checked) return <div className="wrap narrow"><JoinSkeleton /></div>;
  const known = !!company.factory;
  // The invited company fixes the token: never the payroll this tab may also have open.
  const d = depOf(company.factory);

  async function joinWithWallet() {
    setWhich("wallet");
    await job.run("Waiting for your wallet…", async (step) => {
      const c = getConnection() ?? (await connectWallet());
      const rpc = await getRpc();
      const who: Who = { address: c.address, signer: walletSigner(c), label: "you" };
      // Joined before, in another browser: the next screen asks for the keys only if there is something to open.
      const mine = await agreementsOf(rpc, inv!.vault, c.address);
      if (mine.length || (await new VaultClient(rpc, inv!.vault).joins(hexToBytes(inv!.invite)).catch(() => [] as string[])).includes(c.address)) {
        setMe({ who, keys: null, temp: false });
        return;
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
      const asked = await vc.joins(hexToBytes(inv!.invite)).catch(() => [] as string[]);
      if (asked.includes(c.address) || mine.length) {
        setMe({ who, keys, temp: false });
        return;
      }
      // Refuses an account registered with other keys; otherwise registers if needed and asks to join (once).
      await checkExistingAccount(rpc, company!.token, c.address, wk);
      step("Approve joining in your wallet…");
      await joinVault(rpc, who, keys, await wk.auditor(), inv!.vault, hexToBytes(inv!.invite), company!.factory);
      setMe({ who, keys, temp: false });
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
      setMe({ who, keys, temp: true });
    }, { long: true });
  }

  /** A temporary account's backup: its test keys and balance state, for this invite's vault. */
  async function loadTempBackup(f: File) {
    await job.run("Loading the backup…", async () => {
      const b = await readBackupFile(await f.text(), null, null);
      const j = (b.extra as { joiner?: Joiner } | undefined)?.joiner;
      if (!j || j.vault !== inv!.vault || !j.joined) throw new Error("This backup is not for a temporary account of this payroll.");
      write("session", KEY, JSON.stringify(j));
      await keepPut(b.label, b.data, null);
      const kp = Keypair.fromSecret(j.secret);
      setMe({ who: { address: kp.publicKey(), signer: keypairSigner(kp), label: "you" }, keys: newAccountKeys(company!.token, big(j.root)), temp: true });
    });
  }

  async function unlock() {
    await unlockJob.run("Approve the key message in your wallet…", async () => {
      const c = getConnection();
      if (!c) throw new Error("Connect your wallet first.");
      await createKeys(c, company!.token, await getRpc());
    });
  }

  if (!me) {
    return (
      <div className="wrap narrow join">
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
  const view = pub === undefined || (me.keys && pub && pub.status !== 2 && offer?.id !== pub.id) ? "loading" : !pub ? "waiting" : pub.status === 2 ? "declined" : !me.keys ? (pub.status === 0 ? "locked-offer" : "locked-pay") : pub.status === 0 ? "offer" : "pay";
  return (
    <div className="wrap narrow pay-area">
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
      ) : view === "locked-offer" ? (
        <>
          <h1 className="h1">Your offer from {company.name}</h1>
          <Panel testid="offer-locked" job={unlockJob} foot={SIGN_WARNING} action={<Btn onClick={() => void unlock()} loading={!!unlockJob.busy} wallet testid="unlock-offer">Unlock my offer</Btn>}>
            <p className="soft">{company.name} sent you a salary offer. Your wallet's key message opens the amount in this page.</p>
          </Panel>
        </>
      ) : view === "locked-pay" ? (
        <>
          <h1 className="h1">{company.name}</h1>
          <MyPay d={d} who={me.who} keys={null} vault={inv.vault} company={company.name} others={[]} onUnlock={unlock} unlockJob={unlockJob} />
        </>
      ) : view === "offer" ? (
        <>
          <h1 className="h1">Your offer from {company.name}</h1>
          <OfferCard
            d={d}
            company={company.name}
            offer={offer!}
            job={offerJob}
            onSign={() => void offerJob.run("Signing…", async () => { await signOffer(await getRpc(), me.who, inv.vault, me.keys!, offer!.id); setTick((n) => n + 1); })}
            onDecline={() => void offerJob.run("Declining…", async () => { await declineOfferAs(await getRpc(), me.who, inv.vault, offer!.id); setTick((n) => n + 1); })}
          />
        </>
      ) : (
        <>
          <h1 className="h1">My pay</h1>
          <MyPay d={d} who={me.who} keys={me.keys} vault={inv.vault} company={company.name} agreementId={offer!.id} salary={offer!.v !== undefined && offer!.rA !== undefined ? { v: offer!.v, rA: offer!.rA } : undefined} others={[]} wallet={me.temp ? undefined : heldKeys(me.who.address, company.token)} backupExtra={me.temp ? { joiner: readJson<Joiner>("session", KEY) } : undefined} />
        </>
      )}
    </div>
  );
}
