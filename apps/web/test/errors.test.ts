// Plain words for network answers: a transaction result is never "Stellar testnet did not answer".
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { Keypair, Networks, TransactionBuilder, Account, Operation } from "@stellar/stellar-sdk";
import { TxFailed } from "@payday/core";
import { t } from "./harness.ts";
import { explain } from "../src/lib/errors.ts";
import { WalletError, messageSignedBy, signedAsBuilt } from "../src/lib/wallet.ts";

const rejected = (code: string, fee = "515027") => new TxFailed(`send_offers: rejected before inclusion: ${code} fee ${fee}`, undefined, undefined, undefined, code);

t("tx_bad_auth whose fee contains 502 is about the account, not the network", () => {
  const p = explain(rejected("tx_bad_auth"));
  assert.match(p.message, /not from the account this page uses/);
  assert.doesNotMatch(p.message, /did not answer/);
});
for (const s of ["502", "503", "504", "429"]) {
  t(`a fee containing ${s} is not a network failure`, () => assert.doesNotMatch(explain(rejected("tx_insufficient_balance", `51${s}27`)).message, /did not answer/));
}
t("tx_too_late says the approval came too late", () => assert.match(explain(rejected("tx_too_late")).message, /approval came after this transaction expired/));
t("tx_insufficient_balance and tx_insufficient_fee have plain messages", () => {
  assert.match(explain(rejected("tx_insufficient_balance")).message, /enough test XLM/);
  assert.match(explain(rejected("tx_insufficient_fee")).message, /higher fee/);
});
t("test dollars that are not there yet have plain words and a safe retry", () => {
  const p = explain(new TxFailed("fund_run: simulation failed: HostError: Error(Contract, #100)", undefined, 100));
  assert.match(p.message, /test dollars are not in this account yet\. Nothing was sent/);
  assert.ok(p.retry);
});
t("an HTTP 503 is a network failure", () => assert.match(explain(new Error("Request failed with status code 503")).message, /did not answer/));

const a = Keypair.random();
const b = Keypair.random();
const built = new TransactionBuilder(new Account(a.publicKey(), "1"), { fee: "100", networkPassphrase: Networks.TESTNET }).addOperation(Operation.bumpSequence({ bumpTo: "9" })).setTimeout(60).build();
const signedBy = (k: Keypair) => {
  const tx = TransactionBuilder.fromXDR(built.toXDR(), Networks.TESTNET);
  tx.sign(k);
  return tx.toXDR();
};
t("a transaction signed by the connected account passes", () => assert.ok(signedAsBuilt(built.toXDR(), signedBy(a), a.publicKey())));
t("a transaction signed by another account fails", () => assert.ok(!signedAsBuilt(built.toXDR(), signedBy(b), a.publicKey())));
t("a changed transaction fails", () => {
  const other = new TransactionBuilder(new Account(a.publicKey(), "1"), { fee: "200", networkPassphrase: Networks.TESTNET }).addOperation(Operation.bumpSequence({ bumpTo: "9" })).setTimeout(60).build();
  other.sign(a);
  assert.ok(!signedAsBuilt(built.toXDR(), other.toXDR(), a.publicKey()));
});
const msg = "Private Payday: create my private payday keys";
const sep53 = (k: Keypair) => new Uint8Array(k.sign(Buffer.from(createHash("sha256").update(`Stellar Signed Message:\n${msg}`).digest())));
t("a SEP-53 message signature by the connected account passes", () => assert.ok(messageSignedBy(msg, sep53(a), a.publicKey())));
t("a message signature by another account fails", () => assert.ok(!messageSignedBy(msg, sep53(b), a.publicKey())));
t("a wallet that can't sign messages is told so, with another way", () => {
  const p = explain(new WalletError("x", "nomessage"));
  assert.match(p.message, /This wallet can't sign messages, so it can't create private payday keys/);
  assert.ok(p.next);
});
t("declining is a note, not an error; closing the picker says nothing", () => {
  const p = explain(new WalletError("x", "rejected"));
  assert.ok(p.declined && /You declined\. Nothing was sent\./.test(p.message));
  assert.ok(explain(new WalletError("x", "cancelled")).cancelled);
});
t("the wrong network is refused with the next step", () => assert.match(explain(new WalletError("x", "network")).message, /not on Stellar testnet/));

t("a number means what it means in the contract that gave it", () => {
  const says = (label: string, code: number) => explain(new TxFailed(`${label}: simulation failed: HostError: Error(Contract, #${code})`, undefined, code)).message;
  assert.match(says("mint test dollars", 2), /faucet/);
  assert.match(says("mint test dollars", 1), /faucet/);
  assert.match(says("join", 1), /auditor key/);
  assert.match(says("end_agreement", 1), /Only the employer/);
  assert.match(says("withdraw", 3506), /balance on chain/);
  assert.match(says("offer_agreements", 3501), /no private balance/);
  for (const label of ["withdraw", "merge", "private send"]) assert.doesNotMatch(says(label, 2), /worker of this agreement/);
  assert.match(says("init_checks", 35), /payday checks are already set/);
});
