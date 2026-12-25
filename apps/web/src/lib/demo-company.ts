// "Get paid": a demo company run by this page with temporary accounts hires
// the visitor's wallet and two temporary workers, sets payday a few minutes
// ahead, prepares it, and pays everyone on payday.
import { Keypair } from "@stellar/stellar-sdk";
import { VaultClient, hex, newAccountKeys, toBytes32, type Rpc } from "@payday/core";
import { randomScalar } from "stellar-confidential-token-sdk";
import { NEW } from "../config.ts";
import { fundWithFriendbot } from "./cheat.ts";
import { getBook, setBook, updateBook } from "./book.ts";
import { PERIOD_NOW, createCompany, joinVault, lockFromStellar, openRun, payTeam, prepareAndSign, sendOffers, signOffer, tempEmployerKeys, tempWho, uploadAndCheck, type Who } from "./engine.ts";

export interface DemoProgress {
  stage: "setup" | "hiring" | "waiting-signature" | "funding" | "preparing" | "waiting-payday" | "paying" | "done";
  text: string;
}

const hex32 = (x: bigint) => hex(toBytes32(x));
const big = (h: string) => BigInt("0x" + h);
const SALARIES = [3_150_0000000n, 4_200_0000000n, 2_800_0000000n];

export async function runDemoCompany(
  rpc: Rpc,
  p: { visitor: Who; tempVisitor?: boolean; joinVisitor: (vault: string, invite: Uint8Array) => Promise<void>; onProgress: (d: DemoProgress) => void; step: (s: string) => void },
): Promise<void> {
  const say = (stage: DemoProgress["stage"], text: string) => {
    p.onProgress({ stage, text });
    p.step(text);
  };
  say("setup", "The demo company gets its temporary accounts…");
  const emp = Keypair.random();
  const fee = Keypair.random();
  const ws = [Keypair.random(), Keypair.random()];
  await Promise.all([emp, fee, ...ws].map((k) => fundWithFriendbot(rpc, k.publicKey())));
  setBook({
    version: 2,
    mode: "wallet",
    task: "paid",
    factory: NEW.contracts.factory,
    employer: { address: emp.publicKey(), secret: emp.secret() },
    fee: { address: fee.publicKey(), secret: fee.secret() },
    workers: ws.map((k) => ({ address: k.publicKey(), secret: k.secret(), root: hex32(randomScalar()), auditor: hex32(randomScalar()), joined: false })),
    team: [{ name: "You", worker: p.visitor.address }, { name: "Worker 2" }, { name: "Worker 3" }],
    activity: [],
    ...(p.tempVisitor ? { visitor: "temp" as const } : {}),
  });
  const employer = tempWho(emp.secret(), "the demo company");
  const vault = await createCompany(rpc, employer, "Demo Studio", { salt: crypto.getRandomValues(new Uint8Array(32)) });
  const invite = crypto.getRandomValues(new Uint8Array(32));
  say("hiring", "Approve joining the company in your wallet…");
  await p.joinVisitor(vault, invite);
  for (const [i, w] of getBook()!.workers.entries()) {
    say("hiring", `Worker ${i + 2} joins…`);
    await joinVault(rpc, tempWho(w.secret!, `Worker ${i + 2}`), newAccountKeys(NEW.contracts.token, big(w.root)), big(w.auditor), vault, invite);
    updateBook((b) => {
      b.workers[i]!.joined = true;
      b.team[i + 1]!.worker = w.address;
    });
  }
  say("hiring", "The company sends three salary offers…");
  const ids = await sendOffers(rpc, employer, getBook()!.team.map((m, i) => ({ index: i, worker: m.worker!, v: SALARIES[i]! })), PERIOD_NOW);
  for (const [i, w] of getBook()!.workers.entries()) {
    await signOffer(rpc, tempWho(w.secret!, `Worker ${i + 2}`), vault, newAccountKeys(NEW.contracts.token, big(w.root)), ids[i + 1]!);
  }
  say("waiting-signature", "Your offer is below: open it and sign it in your wallet.");
  const vc = new VaultClient(rpc, vault);
  while ((await vc.agreement(ids[0]!)).status !== 1) await new Promise((r) => setTimeout(r, 4000));
  say("funding", "The company locks the money…");
  await openRun(rpc, employer, PERIOD_NOW, Math.floor(Date.now() / 1000) + 4 * 60);
  await lockFromStellar(rpc, employer, PERIOD_NOW, true, (s) => say("funding", s));
  say("preparing", "The company prepares payday…");
  await prepareAndSign(rpc, employer, tempEmployerKeys(getBook()!), PERIOD_NOW, (s) => say("preparing", s));
  const feeWho = tempWho(fee.secret(), "this page's fee account");
  await uploadAndCheck(rpc, feeWho, (s) => say("preparing", s));
  const payBy = getBook()!.payBy!;
  while (Math.floor(Date.now() / 1000) < payBy) {
    say("waiting-payday", `Payday is set. It opens in ${Math.max(0, payBy - Math.floor(Date.now() / 1000))} s; then this page pays everyone.`);
    await new Promise((r) => setTimeout(r, 1000));
  }
  say("paying", "Paying the team…");
  await payTeam(rpc, feeWho, (s) => say("paying", s));
  say("done", "Everyone is paid.");
}
