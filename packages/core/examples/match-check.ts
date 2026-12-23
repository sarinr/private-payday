import { deriveKeys, randomScalar } from "stellar-confidential-token-sdk";
import { checkMatch, commit, createAgreementTerms, reviewOffer, subModQ } from "@payday/core";

// A worker's keys (in the app they come from the worker's wallet).
const worker = deriveKeys(randomScalar(), 1n);

// Employer: commit to a hidden salary of 4,200 test dollars and seal it to the worker.
const salary = 4_200_0000000n; // 7 decimals
const terms = createAgreementTerms(salary, worker.PVK);

// Worker: open the sealed terms and check them against the commitment.
const review = reviewOffer(terms.cAgreed, terms.sealed, worker.vk);
if (!review.ok) throw new Error(review.reason);

// A payment commits to its amount with its own blinding value r_t.
// The employer publishes delta = (r_t − r_a) mod q; anyone can run the match check.
const rT = randomScalar();
const delta = subModQ(rT, terms.rA);
export const exact = checkMatch(terms.cAgreed, commit(salary, rT), delta);
export const short = checkMatch(terms.cAgreed, commit(salary - 1n, rT), delta);
console.log({ salary: review.v === salary, exact, short }); // { salary: true, exact: true, short: false }
