// "Get paid": a demo company run by this page hires the visitor and two temporary workers, prepares
// payday and pays everyone. Every stage reads the chain first, so a reload never repeats a transaction.
import { Keypair } from "@stellar/stellar-sdk";
import { VaultClient, hex, newAccountKeys, toBytes32, type Rpc } from "@payday/core";
import { randomScalar } from "stellar-confidential-token-sdk";
import { NEW } from "../config.ts";
import { fundWithFriendbot } from "./cheat.ts";
import { getBook, setBook, updateBook } from "./book.ts";
import { PERIOD_NOW, checkVault, createCompany, joinVault, lockFromStellar, openRun, payOrdinary, payTeam, paydayAfterSigning, prepareAndSign, resumeCompany, sendOffers, signOffer, tempEmployerKeys, tempWho, uploadAndCheck, type Who } from "./engine.ts";

export interface DemoProgress {
  stage: "setup" | "hiring" | "waiting-signature" | "funding" | "preparing" | "waiting-payday" | "paying" | "done";
  text: string;
}

const hex32 = (x: bigint) => hex(toBytes32(x));
const big = (h: string) => BigInt("0x" + h);
const unhex = (h: string) => Uint8Array.from(h.match(/../g)!.map((x) => parseInt(x, 16)));
const SALARIES = [3_150_0000000n, 4_200_0000000n, 2_800_0000000n];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Whether this tab holds a "Get paid" demo company that has not finished. */
export function demoUnfinished(): boolean {
  const b = getBook();
  return !!b && b.task === "paid" && !!b.employer.secret && !b.demo?.done;
}

export async function runDemoCompany(
  rpc: Rpc,
  p: { visitor: Who; tempVisitor?: boolean; joinVisitor: (vault: string, invite: Uint8Array) => Promise<void>; onProgress: (d: DemoProgress) => void; step: (s: string) => void },
): Promise<void> {
  const say = (stage: DemoProgress["stage"], text: string) => {
    p.onProgress({ stage, text });
    p.step(text);
  };
  if (!demoUnfinished()) {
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
      invite: hex(crypto.getRandomValues(new Uint8Array(32))),
      demo: {},
      ...(p.tempVisitor ? { visitor: "temp" as const } : {}),
    });
  }
  const employer = tempWho(getBook()!.employer.secret!, "the demo company");
  const feeWho = tempWho(getBook()!.fee!.secret!, "this page's fee account");

  if (!getBook()!.company && !(await resumeCompany(rpc))) {
    say("setup", "The demo company is created…");
    await createCompany(rpc, employer, "Demo Studio", { salt: crypto.getRandomValues(new Uint8Array(32)) });
  }
  const vault = getBook()!.company!.vault;
  const vc = new VaultClient(rpc, vault);
  const invite = unhex(getBook()!.invite!);

  // Hiring: the two workers join first (every join settles before the next step), then the
  // visitor alone, so nothing competes with the visitor for the shared auditor id: one join
  // transaction, and one approval for a wallet.
  const asked = await vc.joins(invite);
  const joinedVisitor = asked.includes(p.visitor.address) || getBook()!.team[0]!.agreementId !== undefined;
  say("hiring", "Workers 2 and 3 join the company…");
  const joins = await Promise.allSettled(
    getBook()!.workers.map(async (w, i) => {
      if (w.joined) return;
      await joinVault(rpc, tempWho(w.secret!, `Worker ${i + 2}`), newAccountKeys(NEW.contracts.token, big(w.root)), big(w.auditor), vault, invite);
      updateBook((b) => {
        b.workers[i]!.joined = true;
        b.team[i + 1]!.worker = w.address;
      });
    }),
  );
  const failed = joins.find((j) => j.status === "rejected");
  if (failed) throw (failed as PromiseRejectedResult).reason;
  if (!joinedVisitor) {
    say("hiring", p.tempVisitor ? "You join the company…" : "Approve joining the company in your wallet…");
    await p.joinVisitor(vault, invite);
  }
  if (getBook()!.team.some((m) => m.agreementId === undefined)) {
    say("hiring", "The company sends three salary offers…");
    await sendOffers(rpc, employer, getBook()!.team.map((m, i) => ({ index: i, worker: m.worker!, v: SALARIES[i]! })));
  }
  const ids = getBook()!.team.map((m) => m.agreementId!);
  await Promise.all(getBook()!.workers.map((w, i) => signOffer(rpc, tempWho(w.secret!, `Worker ${i + 2}`), vault, newAccountKeys(NEW.contracts.token, big(w.root)), ids[i + 1]!)));

  if ((await vc.agreement(ids[0]!)).status !== 1) {
    say("waiting-signature", p.tempVisitor ? "Your offer is below: open it and sign it." : "Your offer is below: open it and sign it in your wallet.");
    while ((await vc.agreement(ids[0]!)).status !== 1) await sleep(3000);
  }

  // Funding, with payday right after the plan is signed.
  const now = () => Math.floor(Date.now() / 1000);
  // Time still needed to sign: the proofs and the signature (as paydayAfterSigning counts them, without opening and locking).
  const toSign = () => paydayAfterSigning(3) - now() - 30;
  let run = await vc.runOrNull(PERIOD_NOW);
  // Cancelling is allowed only before payday; after it, the month is funded and paid the ordinary way below.
  if (run && run.status === 0 && now() + toSign() + 30 > Number(run.pay_by) && now() + 10 < Number(run.pay_by)) {
    // Opened before a reload but not funded, and payday is now too close: open it again later.
    say("funding", "Payday came too close while the page reloaded, so the month is opened again with a later payday…");
    try {
      await rpc.send(employer.signer, vc.cancelRunOp(PERIOD_NOW), "cancel_run");
    } catch (e) {
      // #16: the run is no longer Open. A lock sent before the reload was still queued on a busy network and
      // has landed since: carry on from the run as it is now.
      if (!/#16\b/.test(String((e as Error).message))) throw e;
    }
    run = await vc.run(PERIOD_NOW);
  }
  if (!run || run.status === 1) {
    say("funding", "The company opens the month and locks the money…");
    try {
      await checkVault(rpc, tempEmployerKeys(getBook()!));
      await openRun(rpc, employer, PERIOD_NOW, paydayAfterSigning(3));
    } catch (e) {
      // #13: this month is already open. An open sent before the reload was still queued on a busy network
      // and has landed since: carry on from the run as it is now.
      if (!/#13\b/.test(String((e as Error).message))) throw e;
    }
    run = await vc.run(PERIOD_NOW);
  }
  if (run.status === 0) await lockFromStellar(rpc, employer, PERIOD_NOW, true, (s) => say("funding", s));
  const payBy = Number((await vc.run(PERIOD_NOW)).pay_by);
  updateBook((b) => {
    b.period = PERIOD_NOW;
    b.payBy = payBy;
  });

  let plan = await vc.plan();
  const r = await vc.run(PERIOD_NOW);
  if (!plan && r.status === 2 && (r.settled > 0 || now() + toSign() > payBy)) {
    // Funded, but a plan can no longer be signed before payday (a reload took the time): pay this month the ordinary way.
    say("paying", "Payday came before the plan could be signed, so the company pays this month the ordinary way…");
    await payOrdinary(rpc, employer, tempEmployerKeys(getBook()!), PERIOD_NOW, (s) => say("paying", s));
    updateBook((b) => (b.demo = { done: true }));
    say("done", "Everyone is paid.");
    return;
  }
  if (!plan && r.settled === 0) {
    say("preparing", "The company prepares payday…");
    await prepareAndSign(rpc, employer, tempEmployerKeys(getBook()!), PERIOD_NOW, (s) => say("preparing", s));
    plan = await vc.plan();
  }
  if (plan && plan.armed_at === 0n) await uploadAndCheck(rpc, feeWho, (s) => say("preparing", s));
  while (Math.floor(Date.now() / 1000) < payBy) {
    say("waiting-payday", `Payday is set. It opens in ${Math.max(0, payBy - Math.floor(Date.now() / 1000))} s; then this page pays everyone.`);
    await sleep(1000);
  }
  say("paying", "Paying the team…");
  await payTeam(rpc, feeWho, (s) => say("paying", s));
  updateBook((b) => (b.demo = { done: true }));
  say("done", "Everyone is paid.");
}
