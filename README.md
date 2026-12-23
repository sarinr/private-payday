# Private Payday

Confidential payroll on Stellar: salary amounts are not published, and anyone can check that every worker with an accepted agreement was paid exactly what they agreed. The contract cannot force an employer to open, fund or finish a run: verification reports an unfunded or unfinished run as `INCOMPLETE`, and a period with no run as `FAILED`.

**Live demo (Stellar testnet): https://private-payday.pages.dev** — verify the official run in your browser, try to cheat, or run a payroll with temporary test wallets.

![The verify page checking the official demo run: VERIFIED, seven checks passed](docs/verify-page.png)

It is for employers who pay a team in stablecoins and do not want to publish salaries, for workers who want proof of their agreed pay before payday, and for anyone who needs to check that a payroll was met without seeing any salary.

## Quick start

Requirements: Node.js 22.12 or later, pnpm 12.3.4 or later, and internet access to Stellar testnet. No Rust, no Stellar CLI, no secrets. Tested on macOS and on Ubuntu 24.04 (GitHub Actions).

```sh
npm install -g pnpm@12.3.4   # if `pnpm --version` is older
pnpm install && pnpm demo
```

pnpm 9 and 10 stop with `ERR_PNPM_UNSUPPORTED_ENGINE` and the required version; pnpm 11 switches itself to 12.3.4.

The demo runs a fresh payroll on Stellar testnet with real proofs: a new company, five workers with hidden salaries, one underpayment that the contract rejects, then verification. On 23 December 2026 it took 2.3 to 3.4 minutes and spent 0.72–0.76 XLM of free testnet funds from friendbot.

Expected output (abridged; transaction links and totals change on every run):

```
[   1s] Private Payday demo on Stellar testnet (protocol 30)
[  13s] Code check: the committed wasm files are the code deployed on testnet
[  21s] Fee check: rent is normal; estimated cost 0.75 XLM (employer 0.66 XLM, each worker 0.02 XLM)
[  27s] Registering 5 workers on the confidential token...
[  42s] Offering hidden salaries; each worker opens the sealed terms from chain and checks them before accepting...
[  90s] Opening run 202612 (the contract builds the roster itself)...
[ 102s] Funding the run with exactly the sum of the hidden salaries...
[ 105s] Paying each worker with a confidential transfer that must match the signed agreement...
[ 146s]   Trying to underpay the last worker by one unit (real proof, submitted to testnet)...
[ 157s]   rejected: Error(Contract, #20) in the transaction's diagnostic events; simulation said Error(Contract, #20)
[ 165s] Saving a copy of the run's events, so check 6 stays possible after RPC drops them...
[ 166s] Verifying from Stellar RPC only (payday verify)...
Result: VERIFIED
[ 177s] XLM spent in fees: employer 0.67 XLM, workers 0.02 XLM, 0.02 XLM, 0.02 XLM, 0.02 XLM, 0.02 XLM; total 0.75 XLM
[ 177s] Done in 2 min 57 s: VERIFIED
```

## Verify a run

```sh
pnpm verify
```

With no arguments it checks the official demo run, reading only from Stellar testnet:

```
Verifying the official demo run (deployments/runs/CDAR3XPM7XDU6GWQYZVGPN5MNYE2YNTKYVJZPFJ2UOVPQ472ODIH3MR3-202612.json)

Vault CDAR3XPM7XDU6GWQYZVGPN5MNYE2YNTKYVJZPFJ2UOVPQ472ODIH3MR3, period 202612
Company "Demo Co", employer GD3PHZCAWSK5L376K7RNGEE5VDH62QWL5TMXZP5PZJSE3UUR7OO4D4JL
Reclaim delay: 300 s (demo setting)
Run: Settled, 5/5 paid, 0 reclaimed, total 21,620 PTD (public by design)

  [PASS] 1. Vault runs the reviewed code: vault code matches the published hash; created by the published factory
  [PASS] 2. Token, verifier and verification keys match the deployment: token, verifier, six verification keys; no one can change them
  [PASS] 3. Every worker signed: 5/5 agreements accepted by their workers
  [PASS] 4. Fully funded: escrow equals the sum of the hidden salaries
  [PASS] 5. Paid equals agreed: 5/5 payments match their agreements
  [PASS] 6. Money really moved: 5 token transfers from the vault to the worker
  [PASS] 7. Complete: 5/5 paid, 0 outstanding

  Workers (no amounts are shown or known to this tool):
    #1 GDM6GSHCAJO3A5INB7QEXJMXTREIWDEFJ232RFBDVM7IJEIMN4BRKDZ3 Settled — match https://stellar.expert/explorer/testnet/tx/80af39471b929ed1673789300b0762120fb54468b63a6ef697287c308cc93709
    #2 GAGSW36UGAZEZ7JSKPEXHDL4GYF4E4CTZATNFDMXH3YHXMNBVB6RTZC6 Settled — match https://stellar.expert/explorer/testnet/tx/a95a2a43bfc673beda5f38377a6b836b212eb290fc7e32e3b4871b6484752955
    #3 GA2ZBG4A4562A7K2B5JVLS36FGV4YGQRTPXK4C2SJ3UNSKT4MNC3WDUR Settled — match https://stellar.expert/explorer/testnet/tx/3b0e2ed2288dd147c1c0c9aa05c1c14dae06e304a126c328dbdaa1af8321a212
    #4 GBUCVQC3QITTKC5LQ3FGDSS63INQXA3YAXLWXRQBAKSL6OPGAPBJRQF2 Settled — match https://stellar.expert/explorer/testnet/tx/6e147af241e67db4847accc3c6d7ca185793a25d14681462a8c5a939d227812d
    #5 GBBI2277IZX52FMKZZLADCDOEPRI7S76TGHEJR72SPAUV4NF4USHSVGJ Settled — match https://stellar.expert/explorer/testnet/tx/51df0b4869932ba2ef8a5178b42d712fe68306c8741807392ccb88aaabebfbe4

Result: VERIFIED
```

`pnpm verify <vault> <period>` checks any run, and `--json` prints every check. Exit codes: 0 `VERIFIED`, 2 `INCOMPLETE`, 1 `FAILED`.

## How it works

1. The employer offers a hidden salary: a Pedersen commitment `C_agreed = v·G + r_a·H`, with `(v, r_a)` sealed to the worker's viewing key. The worker opens it, checks it against the commitment, and accepts.
2. The employer opens a run. The contract builds the roster from every active agreement; the employer passes no list.
3. The employer funds the run with exactly the sum of the hidden salaries. The contract checks the sum without seeing a salary.
4. Each payment is an OpenZeppelin confidential transfer made by the vault itself. The vault releases it only if it passes the match check, in the same transaction.
5. The run becomes `Settled` only when every roster item is paid. No function sets it directly.

```mermaid
flowchart LR
  E[Employer] -->|offer, open, fund, pay| V[PayrollVault]
  W[Worker] -->|accept| V
  V -->|confidential transfer| T[ConfidentialUSDC]
  T -->|proof| P[Verifier]
  A[Anyone] -->|payday verify| V
```

## The match check

A confidential transfer contains `C_transfer = v'·G + r_t·H`, and the sender knows `r_t`. The employer publishes `delta = (r_t − r_a) mod q`, and the vault accepts the payment only if

```
C_transfer == C_agreed + delta·H
```

If that holds with `v' ≠ v`, the employer has found a relation between `G` and `H`, which means breaking discrete logarithms on the Grumpkin curve, the assumption the token already relies on. `r_a` is uniform and secret, so `delta` reveals nothing about the salary.

## What is public and what is hidden

| Not published | Public |
|---|---|
| Each salary | Who works for which company, and when they are paid |
| Each payment amount | The payroll total of each run |
| The vault's balance during a payout | The number of workers |
| A worker's confidential balance | Any amount withdrawn from the token |

Who can decrypt what, and the limits of this privacy, are in [docs/PRIVACY.md](docs/PRIVACY.md).

## Contracts (Stellar testnet)

Deployed on 23 December 2026 (profile `testnet-demo`, `deployments/testnet-demo.json`):

| Contract | Address | Code hash (sha256) |
|---|---|---|
| PaydayFactory | [`CBMANUO4VTTYYCJ2RLVTRGYPQNMXUTXHHH64G2I24HIDDRV5JOPQQ4PQ`](https://stellar.expert/explorer/testnet/contract/CBMANUO4VTTYYCJ2RLVTRGYPQNMXUTXHHH64G2I24HIDDRV5JOPQQ4PQ) | `06cecd9501af815d38901143f404e02349d1534f9470f01326bbdf9642d11919` |
| PayrollVault (code, one instance per company) | | `1b099f024420f024bd17a41bd479b4d5437c78c4b4cced05fdc43157ef700a71` |
| ConfidentialUSDC (OpenZeppelin token, here over the test dollar) | [`CA57AIGKOBMVHMZZRIA5OIQH5YQEY44IAYMNHHXTUYMXJZLQZVVYOMIO`](https://stellar.expert/explorer/testnet/contract/CA57AIGKOBMVHMZZRIA5OIQH5YQEY44IAYMNHHXTUYMXJZLQZVVYOMIO) | `8cf395ca18801e69af4a890f93483970862f002b11132927c23a6d3c86d5fd05` |
| Verifier (OpenZeppelin example) | [`CAIYY4NWWZOXORTLUQWKQ3IN5U4AXMBNB4HQUNVXSX5FJAGF7VQTA4F5`](https://stellar.expert/explorer/testnet/contract/CAIYY4NWWZOXORTLUQWKQ3IN5U4AXMBNB4HQUNVXSX5FJAGF7VQTA4F5) | `78a749ca2586661fa6a97108db617bc7e9b3a960c328c925cd7c9639be371cfb` |
| Auditor registry (OpenZeppelin example) | [`CAL4MTJ6HZ34Z2UBNTIYH5ZJLYHGKWSC5UVUPPDE6Z2MQNZ4CNOQAAF7`](https://stellar.expert/explorer/testnet/contract/CAL4MTJ6HZ34Z2UBNTIYH5ZJLYHGKWSC5UVUPPDE6Z2MQNZ4CNOQAAF7) | `bf167124eea10028b74396f50ce0d32e453ff900f1e414a74ea9599a63c9d2e8` |
| Payday Test Dollar (DemoFaucet, PTD) | [`CCEPZJF66PPUPOATK3HA326BYSIJTXPX5INUKYP54HOKEFVY3UHJAD26`](https://stellar.expert/explorer/testnet/contract/CCEPZJF66PPUPOATK3HA326BYSIJTXPX5INUKYP54HOKEFVY3UHJAD26) | `2e1803881e7b29f035c9e75fa2710e3b139dee3d9e47bc9fe298891008c65aee` |

The built contracts are committed in `deployments/wasm`; `pnpm check:wasm` checks them against these hashes, and `pnpm demo` checks them against the code running on testnet before it starts.

Key transactions:

- Official demo run, vault `CDAR3XPM…3MR3`, period 202612: [open run](https://stellar.expert/explorer/testnet/tx/43bdfe1df8bd55248e30055ba9148ac840ff554a8baaea7880a70830c5bcb962), [fund run](https://stellar.expert/explorer/testnet/tx/fa3cdb2eb760ce982b6518e827854abccdb1d3d6b166eaf481f517636c0b763a), [first payment](https://stellar.expert/explorer/testnet/tx/80af39471b929ed1673789300b0762120fb54468b63a6ef697287c308cc93709), [underpayment rejected with error 20](https://stellar.expert/explorer/testnet/tx/803a776574b7af44ee15308647cca5b018f8da2ba92a210421e3ae7b21f945e5).
- Verifier: [deployer's manager role revoked](https://stellar.expert/explorer/testnet/tx/2b36de113b5819dee588d4d3d3f1368403e62675cefc24dca1f6f988357b3852), [admin renounced](https://stellar.expert/explorer/testnet/tx/e1d20ae75e009e17326e86a180b656b1416749b2192844077a7f835ff736ce97). Nobody can change its verification keys.
- Auditor registry: [manager role granted to the factory](https://stellar.expert/explorer/testnet/tx/2ceef56910d437da3d926c4149f5d7d4785cb97dd041f0e30a45f4c7fbab3ec0), [deployer's manager role revoked](https://stellar.expert/explorer/testnet/tx/fb09222286766db7ad1caad4c5651ea2eeaa9880d45bdf37646c229157f5773a), [admin renounced](https://stellar.expert/explorer/testnet/tx/dd07a263ac25af668211e545cb300a880a1e702cb7dcb36e8b8920a6aee8c777).

All claims and their evidence: [docs/EVIDENCE.md](docs/EVIDENCE.md).

## Using @payday/core

`packages/core` holds the commitments, sealed terms, match check, payment building and verification used by the CLI and the web app. This example runs offline:

```ts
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
```

```sh
pnpm --filter @payday/core exec tsx examples/match-check.ts
```

The test suite runs this file and fails if this README's copy differs from it.

## Web app

`apps/web` is a static app that talks to Stellar testnet directly. It is live at https://private-payday.pages.dev (Cloudflare Pages; `pnpm --filter @payday/web deploy:pages` after `wrangler login`). Run it locally:

```sh
pnpm --filter @payday/web dev
```

Then open `http://localhost:5173`. Screens, each with a passing browser test against testnet:

- **Verify** (`/verify/:vault/:period`, the home page opens the official run): the seven checks, live in the browser, with no wallet.
- **Try to cheat**: submits a saved underpayment from a new testnet account and shows the contract's error 20.
- **Guest mode** (`/guest`): temporary test wallets for an employer and three workers. Employer: create a company, download the vault key backup, offer salaries, open, fund, pay everyone (it continues after a reload). Worker: open the sealed terms, see the salary, accept or decline, see payments. Auditor: amounts per run, total check, CSV export. Wallet backup download and load.
- **Prover check** (`/prover-check`): one registration proof and one payment proof in the browser.

Tested with Playwright in Chromium, Firefox and WebKit, and in Chromium and WebKit at phone sizes (Pixel 7, iPhone 15 emulation), against the production build and against the live site. Proving runs in a Web Worker.

## Repository layout

```
contracts/      vault, factory, confidential-usdc, demo-faucet (Rust, soroban-sdk 28)
  testdata/     OpenZeppelin auditor and verifier wasm used by tests and deployment
packages/core   @payday/core: cryptography, contract clients, payments, verification
packages/cli    payday verify, payday demo
apps/web        static web app (React, Vite)
scripts/        deploy, redeploy, smoke test, measurements, keepalive, wasm checks
deployments/    testnet addresses, built wasm, saved demo runs
fixtures/       crypto.json, shared by the Rust and TypeScript tests
docs/           ARCHITECTURE.md, PRIVACY.md, EVIDENCE.md
```

## Development

```sh
pnpm install
pnpm test               # core and CLI tests
pnpm test:live          # verification against the official run on testnet
pnpm check:wasm         # committed wasm matches SHA256SUMS and the deployment
pnpm test:contracts     # contract build, tests and clippy (needs Rust 1.100.1 and Stellar CLI 30.0.1)
pnpm --filter @payday/web build && pnpm --filter @payday/web test:e2e   # browser tests against testnet
```

Testnet scripts: `pnpm run deploy:testnet`, `pnpm run redeploy:testnet` (deploy, official demo run and "Try to cheat" data after a testnet reset), `pnpm run smoke:testnet`, `pnpm run companies:testnet` (five companies created at once), `pnpm run keepalive:testnet` (prints the XLM cost; `--yes` submits).

## Limitations

- Unaudited and testnet only.
- Contract unit tests use a stub verifier; real proofs are tested on testnet.
- The on-chain proofs are not zero-knowledge. The amounts are not published, but the proofs come with no formal guarantee that they leak nothing about them.
- The demo's default worker auditor can read payments that workers receive.
- The payroll total of each run is public. In a small team, the public total can reveal salaries.
- Every worker means every worker with an accepted agreement. The contract cannot force an employer to open, fund or finish a run.
- Stellar RPC drops events after about 7 days. Verification then uses the saved copy committed for the official demo run; web app users need their wallet backup to read older payments.
- Losing the vault key locks the funds in the vault.
- The demo uses a test dollar (PTD), not USDC, and a 300-second reclaim delay.
- Companies created at the same moment conflict on the factory's shared auditor counter. `create_company` retries a conflict, up to 3 attempts; five companies created at once on testnet were all created. With many more at once, a creation can still fail after its third attempt: nothing is created, and the employer has to try again. Each failed attempt costs about 0.01 XLM.

## Security, licence and credits

This code is unaudited. Do not use it with real funds.

MIT licence (`LICENSE`). Third-party notices: `THIRD_PARTY_NOTICES.md`.

Built on OpenZeppelin's [confidential token for Stellar](https://github.com/OpenZeppelin/stellar-contracts/tree/v0.8.0/packages/confidential), the [stellar-confidential-token-sdk](https://github.com/brozorec/stellar-confidential-token-sdk) by Boyan Barakov, Nethermind's [UltraHonk verifier for Soroban](https://github.com/NethermindEth/rs-soroban-ultrahonk), and Aztec's [Noir](https://github.com/noir-lang/noir) and [bb.js](https://github.com/AztecProtocol/aztec-packages).
