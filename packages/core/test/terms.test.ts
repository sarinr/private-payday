import { deriveKeys } from "stellar-confidential-token-sdk";
import { check, throws } from "./harness.ts";
import { R_MOD, commit } from "../src/curve.ts";
import { checkTerms, createAgreementTerms, openSealedTerms, reviewOffer, sealTerms } from "../src/terms.ts";

const worker = deriveKeys(0x1234n, 0x99n);
const other = deriveKeys(0x5678n, 0x99n);
const v = 5_000_0000000n;
const t = createAgreementTerms(v, worker.PVK);

const opened = openSealedTerms(t.sealed, worker.vk);
check("worker opens the exact salary", opened.v === v);
check("worker opens the exact blinding", opened.rA === t.rA);
check("r_a is in [1, r_mod)", t.rA > 0n && t.rA < R_MOD);
check("opened terms re-commit to C_agreed", checkTerms(t.cAgreed, opened.v, opened.rA));
const ok = reviewOffer(t.cAgreed, t.sealed, worker.vk);
check("reviewOffer accepts honest terms", ok.ok === true);

// Wrong amount: the employer seals v+10 but commits to v.
const wrongV = { ...t.sealed, ...sealTerms(v + 10n, t.rA, worker.PVK, 0x77n, t.sealed.nonce) };
check("refuses a wrong amount", reviewOffer(t.cAgreed, wrongV, worker.vk).ok === false);
// Wrong blinding: the employer seals another r_a.
const wrongR = sealTerms(v, t.rA + 1n, worker.PVK, 0x78n, t.sealed.nonce);
check("refuses a wrong blinding value", reviewOffer(t.cAgreed, wrongR, worker.vk).ok === false);
// Wrong key: sealed to another worker, or opened with another key.
const toOther = sealTerms(v, t.rA, other.PVK, 0x79n, t.sealed.nonce);
check("refuses terms sealed to another key", reviewOffer(t.cAgreed, toOther, worker.vk).ok === false);
check("another worker cannot accept these terms", reviewOffer(t.cAgreed, t.sealed, other.vk).ok === false);
// Tampered ciphertext.
check("refuses tampered sealed_v", reviewOffer(t.cAgreed, { ...t.sealed, sealedV: t.sealed.sealedV + 1n }, worker.vk).ok === false);
check("refuses tampered nonce", reviewOffer(t.cAgreed, { ...t.sealed, nonce: t.sealed.nonce + 1n }, worker.vk).ok === false);
// Salary rules.
check("rejects a salary that is not a multiple of 10", throws(() => createAgreementTerms(5n, worker.PVK)));
check("rejects a zero salary", throws(() => createAgreementTerms(0n, worker.PVK)));
check("rejects a salary at 2^127", throws(() => createAgreementTerms(1n << 127n, worker.PVK)));
check("checkTerms refuses v not a multiple of 10", !checkTerms(commit(15n, 3n), 15n, 3n));
// Fresh randomness each time.
const t2 = createAgreementTerms(v, worker.PVK);
check("two offers use different blinding and nonce", t2.rA !== t.rA && t2.sealed.nonce !== t.sealed.nonce && !t2.cAgreed.equals(t.cAgreed));
