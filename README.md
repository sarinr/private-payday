# Private Payday

[![ci](https://github.com/sarinr/private-payday/actions/workflows/ci.yml/badge.svg)](https://github.com/sarinr/private-payday/actions/workflows/ci.yml)
[![contracts](https://github.com/sarinr/private-payday/actions/workflows/contracts.yml/badge.svg)](https://github.com/sarinr/private-payday/actions/workflows/contracts.yml)
[![web](https://github.com/sarinr/private-payday/actions/workflows/web.yml/badge.svg)](https://github.com/sarinr/private-payday/actions/workflows/web.yml)

Payroll on Stellar where anyone can check that every worker was paid what they agreed, and the salaries are not published.

[Live demo](https://private-payday.pages.dev) | [Architecture](docs/ARCHITECTURE.md) | [Contracts 0.2](docs/CONTRACTS-0.2.md) | [Privacy](docs/PRIVACY.md) | [Security](SECURITY.md) | [Evidence](docs/EVIDENCE.md)

![The verify page checking the official demo run](docs/verify-page.png)

## Why

A company that pays its team in stablecoins on a public ledger publishes every salary. Confidential tokens hide the amounts, but then nobody outside can tell whether the team was paid correctly, and a worker who is underpaid has only the employer's word.

Private Payday keeps the amounts hidden and makes the obligation checkable:

- **Employers** pay a team without publishing salaries.
- **Workers** sign their salary in advance, see that the money is locked before payday, and can withdraw their pay to their own account. The withdrawn amount becomes public.
- **Auditors** read one company's payments with a key that cannot move money.
- **Anyone** can check a payroll run without an account.

It runs on Stellar testnet with a test dollar and with [Circle testnet USDC](#circle-testnet-usdc). The code is unaudited; see [Limitations](#limitations) and [SECURITY.md](SECURITY.md).

## What 0.2 adds

- **Prepared payday.** Once a month is funded, the employer's browser makes every payment and the employer signs the plan once. Anyone can then upload and check the payments against the chain. On payday anyone can submit them, in order, and nobody, the employer included, can change who is paid or how much. Someone must press it and pay a small network fee: it does not run by itself.
- **Fund from another chain.** A month can be funded with USDC from 23 EVM testnets over Circle CCTP V2: the employer approves and burns on the EVM chain, and any Stellar account delivers it to the vault and locks it. Real transfers were made from Base Sepolia. The other routes use the same Circle contracts and were checked on-chain, without a transfer.
- **Private spending.** A paid worker can send part of their hidden balance to another registered account. The amount stays hidden; the two addresses and the time are public. Each worker registers their own auditor key, so the company's auditor cannot read what a worker sends.
- **An AI agent can run payday.** An MCP server with four tools: read the payroll, verify it, check the plan, and pay the team on payday. No tool accepts an amount, a recipient, a key or a free-form transaction.
- **Your own Stellar wallet.** The web app connects with [Stellar Wallets Kit](https://github.com/Creit-Tech/Stellar-Wallets-Kit). The wallet signs each step, and one fixed message creates the keys that hide amounts. [See which wallets](#wallets).
- **A redesigned app.** One screen per step (Team, Money, Payday, Paid), the same for temporary accounts and wallets, and a page that keeps your place after a refresh.

## How to run

You need Node.js 22.12 or later, pnpm 12.3.4 or later, and internet access. You do not need Rust, the Stellar CLI, a wallet or any secrets.

```sh
git clone https://github.com/sarinr/private-payday.git
cd private-payday
npm install -g pnpm@12.3.4   # skip if `pnpm --version` is 12.3.4 or later
pnpm install && pnpm demo
```

The demo creates a company on testnet, and five workers join with their own auditor keys. The employer offers hidden salaries in one transaction and locks the money, and a refused underpayment is tried with a real proof. The employer prepares payday, signs it and drops the employer and vault keys. An unrelated account then uploads, checks and pays everyone on payday, and the run is verified. On 26 December 2026 it took 2 min 56 s on a Mac. Friendbot supplies the testnet XLM.

```
[  27s] 5 workers join with their own auditor keys: every proof is made at once, then the joins are sent one after another...
[  73s] A payment proof takes 1.7 s here. Opening run 202612 with payday in 74 s, just after the plan will be signed...
[  87s] Trying to underpay the last worker by one unit (real proof, submitted to testnet)...
[ 117s]   the employer and vault keys are dropped; an unrelated account does the rest (signed 31 s before payday)
[ 143s] Payday is set for 2026-12-26T07:09:27.000Z; the plan can no longer change
Result: VERIFIED
[ 176s] Done in 2 min 56 s: VERIFIED
```

Output is abridged. Payday is set from the time the demo measures for one proof on your machine: it only has to come after the employer signs the plan. `pnpm demo --leave-for-agent` stops once payday is set, for an agent to pay.

In the web app, a payroll with temporary accounts (three workers) went from start to paid in 175 s in Chrome on 26 December 2026 (`e2e/payroll.spec.ts`; 337 s before payday was set from the measured signing time). Getting paid with a temporary account, with a reload at each step, took 236 s in Firefox. A wallet payroll offers payday "in about 4 minutes", because people need time to approve each step.

## Verify a payroll

```sh
pnpm verify                     # the official demo run
pnpm verify <vault> <period>    # any run, for example 202612
pnpm verify --json              # every check, machine-readable
```

```
Deployment: testnet-demo (its factory created this vault)

Vault CDPUDYKYERHZZEC52UNCWKIPWTB34DK47PZ7N3WADJHQ6OQ52X7L7WTS, period 202612
Company "Demo Co", employer GAVTXBHY3UNVREAR4G3255XVPMXELAAMCEFABUIR2HGJQK74BRPLX256
Reclaim delay: 300 s (demo setting)
Run: Settled, 5/5 paid, 0 reclaimed, total 18,595 PTD (public by design)

  [PASS] 1. Vault runs the reviewed code: vault code matches the published hash; created by the published factory
  [PASS] 2. Token, verifier and verification keys match the deployment: token, verifier, six verification keys; no one can change them
  [PASS] 3. Every worker signed: 5/5 agreements accepted by their workers
  [PASS] 4. Fully funded: escrow equals the sum of the hidden salaries
  [PASS] 5. Paid equals agreed: 5/5 payments match their agreements
  [PASS] 6. Money really moved: 5 token transfers from the vault to the worker
  [PASS] 7. Complete: 5/5 paid, 0 outstanding

Result: VERIFIED
```

The CLI and the web app run the same code and read from Stellar RPC. No Private Payday server is involved. The reads run in parallel. On 23 December 2026, checking the official run took 1.8 to 1.9 seconds in four of five Node runs (4.1 seconds in the fifth), and 2.4 to 3.4 seconds in Chromium, Firefox and WebKit; before this change it took about 11.6 seconds in Node.

| Result | Meaning | Exit code |
|---|---|---|
| `VERIFIED` | Every check passed | 0 |
| `FAILED` | At least one check failed | 1 |
| `INCOMPLETE` | The run is not fully funded or not fully paid | 2 |
| `COULD_NOT_CHECK` | Stellar RPC kept failing to answer after retries, so nothing was concluded | 3 |
| `NO_RUN` | The vault has no payroll run for that period | 4 |

A read error never counts as a failed check: only a confirmed "not found" is used as an answer. Verification works for vaults of either deployment (the test dollar or Circle testnet USDC): it asks each known factory which one created the vault, and never accepts an unknown factory.

### Prove one salary

A paid worker can prove their own salary to someone they choose, without showing anyone else's: "Prove my salary" in the web app downloads a file, and the other person checks it at [`/proof`](https://private-payday.pages.dev/proof) (the file is read in their browser, never uploaded) or with:

```sh
pnpm payday proof <file>
```

The check uses only chain data: the vault was made by this project's factory and runs the published code, the agreement and that month's item belong to the worker, the item is paid, and the salary in the file opens the agreed commitment. Anyone who gets the file can read that salary for every month of the agreement, and can forward it; see [PRIVACY.md](docs/PRIVACY.md#salary-proofs).

## How it works

```mermaid
flowchart LR
  E[Employer] -->|offers salary, opens, funds, pays| V[Payroll vault]
  W[Worker] -->|accepts salary| V
  V -->|confidential transfer| T[Confidential token]
  T -->|checks proof| P[Verifier]
  A[Anyone] -->|verifies| V
```

1. **Agree.** The employer offers a hidden salary. The worker opens it, checks it and signs the same commitment.
2. **Open.** The vault lists every worker with an accepted agreement. The employer cannot leave anyone out.
3. **Fund.** The employer locks the exact sum of the salaries, from Stellar or from another chain. The vault checks the sum without seeing any salary.
4. **Prepare.** The employer's browser makes every payment and the employer signs the plan once. Anyone uploads and checks the payments; when all pass, the plan is armed and can't change.
5. **Pay.** On payday anyone submits the payments, in order. The vault makes each confidential payment itself, and only if it matches the signed salary.
6. **Settle.** The run becomes `Settled` when every worker on the list is paid. No function sets that status directly.

A month can also be paid the ordinary way, one payment at a time signed by the employer, for example when a worker gave up their pay. The contract functions and errors of 0.2 are in [docs/CONTRACTS-0.2.md](docs/CONTRACTS-0.2.md).

### The match check

A salary `v` is stored as a Pedersen commitment. A confidential transfer carries its own commitment to the amount paid, `v'`, with a different blinding value:

```
C_agreed   = v ·G + r_a·H
C_transfer = v'·G + r_t·H
```

The employer publishes `delta = (r_t − r_a) mod q`. The vault accepts the payment only if:

```
C_transfer == C_agreed + delta·H
```

This holds only when `v' = v`, unless someone can break discrete logarithms on the Grumpkin curve, which the token already relies on. The check and the token transfer happen in one transaction and need no additional circuit.

## What stays hidden

| Not published | Public |
|---|---|
| Each salary | Who works for which company, and when they are paid |
| Each payment amount | The payroll total of each run |
| The vault's balance during a payout | The number of workers |
| A worker's confidential balance | Any amount withdrawn from the token |
| The amount of a private send | Who sent to whom, and when |
| Prepared payments (same hidden data as a normal payment) | That a plan exists, its order and count, before payday |

[docs/PRIVACY.md](docs/PRIVACY.md) lists who can decrypt what.

## Fund from another chain

The Money step can lock USDC from an EVM testnet over [Circle CCTP V2](https://developers.circle.com/cctp). The employer commits the exact total on Stellar, then approves and burns that amount on the EVM chain with a hook that names the vault. Any Stellar account (the page's fee account) delivers it with Circle's forwarder and locks it with `fund_from_balance`. Fast transfers are used where a chain offers them; a standard transfer has no fee but waits for the chain's finality.

Real transfers were made from Base Sepolia. The other routes use the same Circle contracts and were checked on-chain, without a transfer.

- 23 routes are available: `pnpm payday routes` or `pnpm exec tsx scripts/cctp-routes.ts` checks every one on chain, read-only, and writes [`docs/cctp-routes.json`](docs/cctp-routes.json). Circle lists EDGE and Injective, but they are not offered. For Arc, the burn could not be simulated, so only its contracts were checked.
- A reload at any point (after the approval, after the burn, while Circle confirms, after the money arrived) continues from what the chains say; nothing is burned, delivered or locked twice. Tested on 26 December 2026 with a real Base Sepolia transfer of 1.000131 Circle testnet USDC into vault [`CDOBBARV…`](https://stellar.expert/explorer/testnet/contract/CDOBBARVHKY4A7F2TWWVS3OCX27VLAH5UDZS7RGAPQ4SCSV3S532S2OB) (`e2e/crosschain.spec.ts`): one [burn](https://sepolia.basescan.org/tx/0xe9110a62c305bfe02f3f39132755ee6dafe68ca4fac0a2e16726928f7a8ce804), one [delivery to the vault](https://stellar.expert/explorer/testnet/tx/4f08e09fe51493843796c375425c101afad28a99013dd95498e4fbf2f2472c42), the month funded once.
- From the CLI: `pnpm payday fund <vault> <period> --from <chain> --evm-key <file>`.

## Let an AI agent run payday

```sh
claude mcp add private-payday -- pnpm --silent mcp
```

The MCP server in `packages/mcp` has four tools: `payroll_status`, `verify_payroll`, `check_plan` and `pay_team`. Paying uses a testnet account that only pays fees. No tool accepts an amount, a recipient, a key or a free-form transaction, so an agent can start payday but can't change who is paid, how much, or pay early: the contract fixes all three. Text from the chain, such as a company name, is cut and marked as data. [docs/AGENT-TEST.md](docs/AGENT-TEST.md) shows a run where an agent paid a team with these tools.

## Wallets

"Connect wallet" opens the Stellar Wallets Kit's own picker. It offers every Kit wallet whose module signs both transactions and messages, passes the network to the wallet, and needs no outside project id or relay: Varial, xBull (with its browser extension), Hana, Bitget, Cactus Link, D'CENT, Fordefi, Klever, OneKey and Scopuly. Left out: WalletConnect (an outside project id and relay), Ledger and Trezor (no message signing), HOT and MetaMask (outside SDKs), Albedo and Rabet (no message signing), LOBSTR (its module drops the network, so it can't be told to use testnet) and GHOSTSIG (a popup only, which this page's cross-origin isolation cuts off).

Tested with a real wallet: [TO FILL AT RELEASE: the wallets confirmed by hand]. The others are offered because their modules meet the rules above, not because they were tested.

The wallet signs each step that needs its permission, and one fixed message, signed twice the first time, creates the keys that hide amounts. The keys stay in the page's memory: after a refresh the page shows what it can and asks for the message once, only when needed. A wallet that signs the message differently each time can't make the same keys again, and the page says so.

## Use the library

`packages/core` contains the commitments, match check, payment building and verification used by the CLI and the web app. This example runs offline:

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

## Contracts

0.2 was deployed on Stellar testnet on 25 December 2026, with the test dollar and with Circle testnet USDC. Code hashes are in the deployment files, and `pnpm check:wasm` compares them with the committed builds.

| 0.2 contract | Test dollar | Circle testnet USDC |
|---|---|---|
| Payday factory | [`CD4WEQVM…`](https://stellar.expert/explorer/testnet/contract/CD4WEQVMNHGKXMCG6OKLDAZ5KAKDQHR3KJ5LG4UNQ63CCQOGML4TXR5Q) | [`CBPEAZSP…`](https://stellar.expert/explorer/testnet/contract/CBPEAZSP3BKDOWY5OJSMTDYY3XWAG3YU3NNVS523H4O3QZWI4YDCRM57) |
| Confidential token | [`CCIJOEIA…`](https://stellar.expert/explorer/testnet/contract/CCIJOEIAR55F2KS4C46PHM7GMZ3LGPYVAT7X57W7TE3E5G3JNSC2CJL3) | [`CDYGYUKH…`](https://stellar.expert/explorer/testnet/contract/CDYGYUKH2TAQWQZIZBQV34VHLLOS4FKUPNVWA62BFW74NTJF422RTW2G) |
| Underlying | Test dollar [`CA57XZGL…`](https://stellar.expert/explorer/testnet/contract/CA57XZGLMEWEPBSQORDZSJYBS4AU3UVWQNYM27DH4EBYFC4QLGYNVQWI) | Circle testnet USDC [`CBIELTK6…`](https://stellar.expert/explorer/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA) |
| All addresses | [`deployments/testnet-demo-v02.json`](deployments/testnet-demo-v02.json) | [`deployments/testnet-circle-v02.json`](deployments/testnet-circle-v02.json) |

Official 0.2 run: [TO FILL AT RELEASE: vault, month, check link and transactions of the official test dollar run, prepared and paid by an unrelated account, with the refused underpayment].

The 0.1 deployments stay on testnet and their check links keep working:

| Contract | Address |
|---|---|
| Payday factory | [`CAD5KLANZ33BRT3W4IE2RJ7YR7MRHCF4TMCUH3HCUMPQTM5JCKBJNBDQ`](https://stellar.expert/explorer/testnet/contract/CAD5KLANZ33BRT3W4IE2RJ7YR7MRHCF4TMCUH3HCUMPQTM5JCKBJNBDQ) |
| Payroll vault, official demo run | [`CDPUDYKYERHZZEC52UNCWKIPWTB34DK47PZ7N3WADJHQ6OQ52X7L7WTS`](https://stellar.expert/explorer/testnet/contract/CDPUDYKYERHZZEC52UNCWKIPWTB34DK47PZ7N3WADJHQ6OQ52X7L7WTS) |
| Confidential token | [`CCRGUXYMZRTHFIC6EO4WBKHODOMWW7AGI6JVIJ5VDNG4CBFRYPPK5FBN`](https://stellar.expert/explorer/testnet/contract/CCRGUXYMZRTHFIC6EO4WBKHODOMWW7AGI6JVIJ5VDNG4CBFRYPPK5FBN) |
| Proof verifier | [`CA2OCYUQ5XH3O3IQUBRLSDIXNSDYSC64RVMP7WQPCASE35H4MKXQONVE`](https://stellar.expert/explorer/testnet/contract/CA2OCYUQ5XH3O3IQUBRLSDIXNSDYSC64RVMP7WQPCASE35H4MKXQONVE) |
| Auditor registry | [`CBTHIRCMGF7HP6L2UWNCDW32BMI6ZSC46LBFVFSQ6EDN4CB2UMFLRVPS`](https://stellar.expert/explorer/testnet/contract/CBTHIRCMGF7HP6L2UWNCDW32BMI6ZSC46LBFVFSQ6EDN4CB2UMFLRVPS) |
| Test dollar (PTD) | [`CA3HVVUDV7XSKWKHB6V34PWG4QFNTL7P7C6ZLLNU5FHDEX2AGJ3ZDI76`](https://stellar.expert/explorer/testnet/contract/CA3HVVUDV7XSKWKHB6V34PWG4QFNTL7P7C6ZLLNU5FHDEX2AGJ3ZDI76) |

Transactions from the official run: [open](https://stellar.expert/explorer/testnet/tx/56cdbc9d91e7e16bd9427f53378fbca1b27176de776db4074b55cde9ff1a4c78), [fund](https://stellar.expert/explorer/testnet/tx/c71deed5619eee1b47aae966068932e35ed3fe09e356a8e64f52c6fb57472352), [first payment](https://stellar.expert/explorer/testnet/tx/a1217fabb5801a9558b95d156d1f860adad33aea817057b9fe452c63a09fc0d1), [rejected underpayment](https://stellar.expert/explorer/testnet/tx/6614f103580b033ddeb11106d6b349d2555f6167cb60a505275740aeb60eb4ba).

## Circle testnet USDC

The same contracts also run over Circle testnet USDC.

**0.2:** [TO FILL AT RELEASE: two months with a leaver and a joiner, one month funded from Base Sepolia over CCTP; check links and transactions]. The 0.2 Circle employer is `GDMCWGVKITOZMILNRUL6UXQQK3H2ITCLXIG2GFLOUZPZTTQZ3U75Q77V`.

**0.1:** One company paid Circle testnet USDC for two months: three workers in December 2026; then one worker left, one joined, and January 2027's roster, built by the contract, left out the leaver and included the newcomer. One worker withdrew 1 Circle testnet USDC to their own account.

- [Check December 2026](https://private-payday.pages.dev/verify/CAZDRR62K5EOO2WM5GOYDZZLMAESP5WSGYTELDLKVGEAZPKQQHIKIC4G/202612) and [January 2027](https://private-payday.pages.dev/verify/CAZDRR62K5EOO2WM5GOYDZZLMAESP5WSGYTELDLKVGEAZPKQQHIKIC4G/202701), or `pnpm verify CAZDRR62K5EOO2WM5GOYDZZLMAESP5WSGYTELDLKVGEAZPKQQHIKIC4G 202612`.
- Circle testnet USDC: [`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`](https://stellar.expert/explorer/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA), the asset contract of USDC from Circle's testnet issuer. Factory [`CC2TLOSC…`](https://stellar.expert/explorer/testnet/contract/CC2TLOSCDMU4H5US2M3QQQQOMFR6KEWXYCSBCPRWH4CC4B5C6FT44EUG), confidential token [`CBMWM2X7…`](https://stellar.expert/explorer/testnet/contract/CBMWM2X7K3ZRABZNJ5NIDMXG4POKOT5PLJ4K66FC2QVVZFSHTG6UZT5T), vault [`CAZDRR62…`](https://stellar.expert/explorer/testnet/contract/CAZDRR62K5EOO2WM5GOYDZZLMAESP5WSGYTELDLKVGEAZPKQQHIKIC4G); all addresses are in [`deployments/testnet-circle.json`](deployments/testnet-circle.json).
- Transactions: [fund December](https://stellar.expert/explorer/testnet/tx/900ab76a6d48e47d1c7f10498164f9db16adb27e4e653f4026b28b88d25d302c), [worker ends agreement](https://stellar.expert/explorer/testnet/tx/49414b887720b0a5914e5eaa818223506b4f63a0d17947298e33b17797b5d8a2), [open January](https://stellar.expert/explorer/testnet/tx/9e4f02328d296adfbbee45881b175757886e97763afb6de39888cd20dcae0d39), [fund January](https://stellar.expert/explorer/testnet/tx/92bf8147d8379aec2bd22b9aea71e351d1d970a7fcdc4fa9c12bacb74bdc6a8e), [withdrawal](https://stellar.expert/explorer/testnet/tx/2a7ae2c4e7ccd417a488291047105ab8e8280c63e4f22ac9cb1b3779b86ad550).
- Funding needs a manual step at [Circle's faucet](https://faucet.circle.com) (a captcha, 20 Circle testnet USDC per request), again after any testnet reset. The steps are in [ARCHITECTURE.md](docs/ARCHITECTURE.md#circle-testnet-usdc-deployment).
- Circle can freeze Circle testnet USDC (its issuer has `auth_revocable` set) but cannot claw it back today. A frozen token balance would stop deposits and withdrawals for every vault; ARCHITECTURE.md explains what that means.

The home page, the test payroll, "Try to cheat" and `pnpm demo` use the test dollar (PTD), because it needs no faucet captcha.

## Verify the contract code

The factory, payroll vault, confidential token and test dollar are built and attested following [SEP-55](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0055.md) (draft). CI builds them with `sh scripts/build-contracts.sh`, checks the result equals the committed wasm, and attests each file with GitHub's build provenance. Each wasm carries `source_repo=github:sarinr/private-payday` and `home_domain=private-payday.pages.dev` in its metadata, and every exported item has a doc that explorers show.

```sh
gh attestation verify deployments/wasm/payday_vault.wasm -R sarinr/private-payday
GITHUB_TOKEN=$(gh auth token) pnpm check:build
```

`pnpm check:build` downloads the code each contract runs from testnet, reads its `source_repo`, and checks the GitHub attestation for that hash. An attestation shows which repository and CI run built the code. It is not an audit. The proof verifier and the auditor registry are OpenZeppelin example contracts this project did not build, so they are not attested.

## Development

```
contracts/      payroll vault, factory, confidential token, test dollar (Rust)
packages/core   cryptography, contract clients, payments, verification (TypeScript)
packages/cli    payday verify, proof, demo, prepare, check, pay, send, fund, routes
packages/mcp    the MCP server for an AI agent (four tools)
apps/web        static web app (React, Vite)
scripts/        deployment and testnet scripts
deployments/    addresses, built contracts, saved runs
docs/           architecture, privacy, evidence
```

```sh
pnpm test                            # core and CLI tests
pnpm test:live                       # verification against testnet
pnpm test:contracts                  # needs Rust 1.100.1 and Stellar CLI 30.0.1
pnpm check:wasm                      # committed builds match both deployments
GITHUB_TOKEN=$(gh auth token) pnpm check:build   # deployed code matches its attestation
pnpm --filter @payday/web dev        # web app on http://localhost:5173
pnpm --filter @payday/web build && pnpm --filter @payday/web test:e2e
```

Contract interfaces, state machines, error codes, invariants and deployment are described in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). [docs/EVIDENCE.md](docs/EVIDENCE.md) links each claim to a test, a command or a transaction.

## Limitations

**Security**

- The code is unaudited and runs on testnet only. Report problems as described in [SECURITY.md](SECURITY.md).
- Contract unit tests use a stub verifier. Real proofs are tested on testnet.
- Losing the vault key locks the money in the vault.

**Privacy**

- The on-chain proofs are not zero-knowledge. The amounts are not published, but the proofs come with no formal guarantee that they leak nothing about them. See [OpenZeppelin's explanation](https://github.com/OpenZeppelin/stellar-contracts/blob/v0.8.0/packages/confidential/README.md#zero-knowledge-setting).
- The payroll total is public. In a small team it can reveal salaries.
- A withdrawal is public. Withdrawing a whole salary reveals it.
- The demo's default worker auditor can read every payment those workers receive.

**Scope**

- "Every worker" means every worker with an accepted agreement. The contract cannot force an employer to open, fund or finish a run.
- The demo uses a test dollar and a 300-second reclaim delay. The Circle testnet USDC run needs a manual faucet step, and Circle can freeze that asset.
- A salary proof reveals the salary for every month of the agreement to whoever gets the file, and can be forwarded. It does not prove who is showing it.
- Stellar RPC keeps events for about 7 days. After that, check 6 needs a saved copy of the run. The web app keeps each balance and the vault's state in the browser after every read (encrypted with the wallet's key for wallets; in the tab for temporary accounts), and My pay and the employer screens offer "Download backup" and "Load backup". A browser with neither a saved state nor a backup that opens the balance on chain can't open that money once RPC has dropped the events: the money stays on chain, but this app can't move it until a state is loaded. A temporary account's backup holds its test keys in plain text.
- In WebKit (Playwright's Safari engine) the page can crash while proving when several provers run on one machine. Capping the prover at 4 threads made this rarer, not impossible: it happened twice more on 24 Dec 2026, once in a live run with five payrolls proving in parallel and once in the first attempt of the CI testnet-demo run (the rerun passed). In Firefox the prover once stopped answering; the page restarted it and the payroll finished late. Details are in [EVIDENCE.md](docs/EVIDENCE.md).
- Many companies created, or many workers joining, at the same moment can conflict over the shared auditor id. The client retries up to 8 times with random delays; after that, the person has to try again. Five joins at once succeeded in three rounds of `scripts/join-race.ts --workers 5 --rounds 3`.

**Prepared payday and funding (0.2)**

- A prepared payday covers only a month that is already funded, and it can't be cancelled or changed once armed.
- Someone must submit payday and pay a small network fee: it does not run by itself. The employer can also choose not to prepare one.
- One prepared payday per vault at a time: next month can't be funded until this month's is paid.
- If a worker gave up their pay, or anyone in the month was already paid or reclaimed, that month is paid the ordinary way.
- Prepared payments are public before payday: the same hidden data as a normal payment, not the amounts.
- Storing a prepared payday costs rent, paid by whoever uploads it: about 0.022 testnet XLM per worker per day until payday plus 7 days.
- Funding from another chain depends on Circle. Real transfers were made from Base Sepolia. The other routes use the same Circle contracts and were checked on-chain, without a transfer.
- Join requests, addresses and payroll totals are public.

**Wallets (0.2)**

- Hidden-amount keys are made and used in the web page, so you trust the page for that. Signing the key message on another site would give that site the keys; the page says to sign it only on private-payday.pages.dev.
- Wallets that sign the key message differently each time can't be used; the page checks this the first time and explains it.

## Related work

- [Lucent](https://github.com/ToluLabs/Lucent): confidential payments on Stellar, including payroll, escrow and selective disclosure. Its payroll contract pays an employer-chosen list in one atomic run.
- [Opal](https://github.com/eugenennamdi/Opal): confidential payroll and invoicing with auditor view keys.
- [Ledgerline](https://github.com/growthmindsetgg/ledgerline): confidential payroll and expenses, where the auditor matches decrypted amounts against the books.
- [Tally](https://github.com/Tally-Network/Tally): confidential payouts whose total can be proved to a donor or auditor.

Private Payday focuses on a different question: whether each hidden payment equals the amount its worker signed, checked by the contract before the money moves.

## Credits

Built on OpenZeppelin's [confidential token for Stellar](https://github.com/OpenZeppelin/stellar-contracts/tree/v0.8.0/packages/confidential), the [Stellar Confidential Token SDK](https://github.com/brozorec/stellar-confidential-token-sdk), Nethermind's [UltraHonk verifier for Soroban](https://github.com/NethermindEth/rs-soroban-ultrahonk), and Aztec's [Noir](https://github.com/noir-lang/noir) and [bb.js](https://github.com/AztecProtocol/aztec-packages).

## Licence

[MIT](LICENSE). Third-party notices are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
