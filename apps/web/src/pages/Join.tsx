// An invite link: /join#v=<vault>&i=<invite id>. It holds only the vault and
// a random invite id. The worker joins with a wallet or a temporary account,
// waits for the offer, sees the salary and signs or declines.
import { useEffect, useMemo, useState } from "react";
import { Keypair } from "@stellar/stellar-sdk";
import { VaultClient, confidentialAccount, hex, keypairSigner, newAccountKeys, toBytes32 } from "@payday/core";
import { randomScalar, type KeyPair } from "stellar-confidential-token-sdk";
import { NEW, NEW_CIRCLE } from "../config.ts";
import { getRpc } from "../lib/rpc.ts";
import { useJob } from "../lib/job.ts";
import { fundWithFriendbot } from "../lib/cheat.ts";
import { getConnection, useConnection, walletSigner } from "../lib/wallet.ts";
import { SIGN_WARNING } from "../lib/keys.ts";
import { KeysRefused, checkExistingAccount, createKeys } from "../lib/wallet-keys.ts";
import { declineOfferAs, joinVault, signOffer, workerOffers, type OfferView, type Who } from "../lib/engine.ts";
import { Btn, Wait } from "../components/kit.tsx";
import { ProblemBox, useTitle } from "../components/ui.tsx";
import { WalletDialog } from "../components/WalletDialog.tsx";
import { MyPay, OfferCard } from "./payroll/Worker.tsx";

const KEY = "payday.joiner.v1";
const hexToBytes = (h: string) => Uint8Array.from(h.match(/../g)!.map((x) => parseInt(x, 16)));
const big = (h: string) => BigInt("0x" + h);

interface Joiner {
  vault: string;
  secret?: string;
  address: string;
  root?: string;
  auditor?: string;
  joined: boolean;
}

function readInvite(): { vault: string; invite: string } | null {
  const q = new URLSearchParams(location.hash.slice(1));
  const vault = q.get("v") ?? "";
  const invite = q.get("i") ?? "";
  return /^C[A-Z2-7]{55}$/.test(vault) && /^[0-9a-f]{64}$/.test(invite) ? { vault, invite } : null;
}

export function JoinPage() {
  useTitle("Join a payroll");
  const inv = useMemo(readInvite, []);
  const conn = useConnection();
  const job = useJob();
  const [company, setCompany] = useState<{ name: string; token: string; factory: string } | null>(null);
  const [me, setMe] = useState<{ who: Who; keys: KeyPair } | null>(null);
  const [offer, setOffer] = useState<OfferView | null>(null);
  const [dialog, setDialog] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);

  useEffect(() => {
    if (!inv) return;
    (async () => {
      const rpc = await getRpc();
      const c = await new VaultClient(rpc, inv.vault).company();
      // The factory that created this vault: only a 0.2 factory can take a join.
      const { FactoryClient } = await import("@payday/core");
      let factory = "";
      for (const d of [NEW, NEW_CIRCLE]) if (d && !factory && (await new FactoryClient(rpc, d.contracts.factory).isCompany(inv.vault).catch(() => false))) factory = d.contracts.factory;
      setCompany({ name: c.name, token: c.token, factory });
    })().catch(() => setCompany(null));
  }, [inv]);
  useEffect(() => {
    if (!inv || !company) return;
    // A temporary account from earlier in this tab.
    const raw = sessionStorage.getItem(KEY);
    const j = raw ? (JSON.parse(raw) as Joiner) : null;
    if (j?.vault === inv.vault && j.secret && j.joined) {
      const kp = Keypair.fromSecret(j.secret);
      setMe({ who: { address: kp.publicKey(), signer: keypairSigner(kp), label: "you" }, keys: newAccountKeys(company.token, big(j.root!)) });
    }
  }, [inv, company]);
  useEffect(() => {
    if (!me || !inv) return;
    let live = true;
    const load = () => getRpc().then((rpc) => workerOffers(rpc, inv.vault, me.who.address, me.keys)).then((o) => live && setOffer(o.find((x) => x.status === 0 || x.status === 1) ?? null), () => undefined);
    void load();
    const t = setInterval(load, 5000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [me, inv]);

  if (!inv) return <div className="wrap narrow"><h1 className="h1">This invite link is not complete</h1><p className="soft">Ask the employer to copy it again.</p></div>;
  if (!company) return <div className="wrap narrow"><Wait text="Reading the company from Stellar testnet…" /></div>;
  const known = !!company.factory;

  async function joinWithWallet() {
    setRefused(null);
    const conn = getConnection();
    if (!conn) return;
    await job.run("Waiting for your wallet…", async (step) => {
      const rpc = await getRpc();
      step("Approve the key message in your wallet (twice)…");
      const wk = await createKeys(conn!, company!.token);
      const who: Who = { address: conn!.address, signer: walletSigner(conn!), label: "you" };
      if ((await rpc.xlmBalance(conn!.address)) === null) {
        step("Your account has no test XLM. Funding it from friendbot…");
        await fundWithFriendbot(rpc, conn!.address);
      }
      const keys = await wk.account();
      if ((await checkExistingAccount(rpc, company!.token, conn!.address, wk)) === "new") {
        step("Approve joining in your wallet (one approval)…");
        await joinVault(rpc, who, keys, await wk.auditor(), inv!.vault, hexToBytes(inv!.invite), company!.factory);
      } else {
        step("Approve the join request in your wallet…");
        await rpc.send(who.signer, new VaultClient(rpc, inv!.vault).requestJoinOp(conn!.address, hexToBytes(inv!.invite)), "request_join");
      }
      setMe({ who, keys });
    }).catch((e) => e instanceof KeysRefused && setRefused(e.message));
  }

  async function joinTemp() {
    await job.run("Making a temporary account…", async (step) => {
      const rpc = await getRpc();
      const kp = Keypair.random();
      await fundWithFriendbot(rpc, kp.publicKey());
      const root = randomScalar();
      const auditor = randomScalar();
      const j: Joiner = { vault: inv!.vault, secret: kp.secret(), address: kp.publicKey(), root: hex(toBytes32(root)), auditor: hex(toBytes32(auditor)), joined: false };
      sessionStorage.setItem(KEY, JSON.stringify(j));
      const who: Who = { address: kp.publicKey(), signer: keypairSigner(kp), label: "you" };
      const keys = newAccountKeys(company!.token, root);
      step("Joining…");
      await joinVault(rpc, who, keys, auditor, inv!.vault, hexToBytes(inv!.invite), company!.factory);
      sessionStorage.setItem(KEY, JSON.stringify({ ...j, joined: true }));
      setMe({ who, keys });
    });
  }

  if (!me) {
    return (
      <div className="wrap narrow join">
        <h1 className="h1">{company.name} invited you to its payroll</h1>
        <p className="lead soft">Join first. Then {company.name} can send you a private salary offer.</p>
        {!known && <p className="err" data-testid="unknown-vault">This vault is not from a factory this page can join. Ask the employer for a new invite.</p>}
        {conn && <p className="soft small">{SIGN_WARNING}</p>}
        <div className="stack">
          <Btn onClick={() => (conn ? void joinWithWallet() : setDialog(true))} disabled={!!job.busy || !known} testid="join-wallet">{conn ? "Join with my wallet" : "Join with my wallet"}</Btn>
          <Btn kind="quiet" onClick={joinTemp} disabled={!!job.busy || !known} testid="join-temp">Use a temporary account</Btn>
        </div>
        {refused && <p className="err" role="alert">{refused}</p>}
        {job.busy && <Wait text={job.busy} />}
        {job.problem && <ProblemBox p={job.problem} />}
        {dialog && <WalletDialog onClose={() => setDialog(false)} onConnected={() => void joinWithWallet()} />}
      </div>
    );
  }
  return (
    <div className="wrap narrow">
      {!offer ? (
        <div className="empty" data-testid="join-waiting">
          <h1 className="h1">You asked to join {company.name}</h1>
          <p className="soft">The employer sees your address and decides whether to send you an offer. This page checks every few seconds.</p>
          <Wait text="Waiting for the offer…" />
        </div>
      ) : offer.status === 0 ? (
        <OfferCard
          company={company.name}
          offer={offer}
          busy={!!job.busy}
          onSign={() => job.run("Signing…", async () => { await signOffer(await getRpc(), me.who, inv.vault, me.keys, offer.id); })}
          onDecline={() => job.run("Declining…", async () => { await declineOfferAs(await getRpc(), me.who, inv.vault, offer.id); })}
        />
      ) : (
        <>
          <h1 className="h1">My pay</h1>
          <MyPay who={me.who} keys={me.keys} vault={inv.vault} company={company.name} agreementId={offer.id} salary={offer.v !== undefined && offer.rA !== undefined ? { v: offer.v, rA: offer.rA } : undefined} others={[]} />
        </>
      )}
      {job.busy && <Wait text={job.busy} />}
      {job.problem && <ProblemBox p={job.problem} />}
    </div>
  );
}

export const _unused = confidentialAccount;
