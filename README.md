# Private Payday

[![ci](https://github.com/sarinr/private-payday/actions/workflows/ci.yml/badge.svg)](https://github.com/sarinr/private-payday/actions/workflows/ci.yml)
[![contracts](https://github.com/sarinr/private-payday/actions/workflows/contracts.yml/badge.svg)](https://github.com/sarinr/private-payday/actions/workflows/contracts.yml)
[![web](https://github.com/sarinr/private-payday/actions/workflows/web.yml/badge.svg)](https://github.com/sarinr/private-payday/actions/workflows/web.yml)

Private payroll in stablecoins on Stellar. Fund a month from the chain you use, set payday once, and pay your whole team without publishing a salary.

Each worker signs their salary in advance, and the contract accepts only a payment that equals it. Once payday is set, nobody can change who is paid or how much, not even the employer. Anyone, or an AI agent, can start it on the day, and anyone can check that the whole team was paid.

[Live app](https://private-payday.pages.dev) · [Check the official payroll](https://private-payday.pages.dev/verify/CC7WD4O3HI44SQBERPQTQB5THPBLACNAAQLI2JBYK3FMMLU7D5ZBXYZE/202612) · [Architecture](docs/ARCHITECTURE.md) · [Privacy](docs/PRIVACY.md) · [Evidence](docs/EVIDENCE.md)

![The home page: the official payroll, checked live and verified, with every worker paid in full and the salaries covered](docs/screenshot.png)

Private Payday runs on Stellar testnet with test money. The code is unaudited; see [Limitations](#limitations).

## Why

A company that pays its team in stablecoins on a public ledger publishes every salary. Confidential tokens hide the amounts, but then nobody outside can tell whether the team was paid correctly, and an underpaid worker has only the employer's word. Private Payday keeps each amount hidden and makes the obligation public: the contract pays only what each worker signed, and anyone can check the result.

## Who it is for

- **Employers:** companies, DAOs and remote teams that pay people in stablecoins and don't want salaries on a public ledger.
- **Workers:** people who need proof that their pay matches what they agreed.
- **Auditors:** people who need to read every payment a payroll makes, without being able to move money.

## Features

| Feature | What it means |
|---|---|
| [Hidden salaries, agreed and signed](#how-it-works) | The employer offers a hidden salary; the worker opens it, checks it and signs it |
| [Exact pay, enforced by the contract](#the-match-check) | A payment that differs from the signed salary by one unit is refused on chain |
| [Prepared payday](#how-it-works) | The employer signs every payment of a month once, then can go offline |
| [Funding from Stellar or 23 EVM testnets](#fund-from-another-chain) | USDC arrives over Circle CCTP V2; real transfers were tested from Base Sepolia |
| [Payday started by an AI agent](#let-an-ai-agent-run-payday) | An agent can submit payday but has no way to change it |
| [Private spending and withdrawal](#how-it-works) | Workers send pay on with the amount hidden, or withdraw it to their own account |
| [Public checks](#verify-a-payroll) | Seven checks anyone can run, from the chain, with no account |
| [Dashboards for employers and workers](#dashboards) | Connect a wallet and the app finds its companies, offers and pay from public data |
| [Salary proofs](#prove-a-salary) | A worker proves one salary to someone they choose |
| [Auditor access](#give-an-auditor-access) | An encrypted file lets an auditor read every payment, and move nothing |
| [Your own Stellar wallet, or a temporary account](#wallets) | Ten wallets through Stellar Wallets Kit, or a throwaway testnet account in the tab |
| [Test dollars and Circle testnet USDC](#deployed-contracts) | Both run on the same contracts |

## Try it

1. Open [private-payday.pages.dev](https://private-payday.pages.dev), press **Try the demo**, then **Start the demo**. No wallet or install is needed: the page makes temporary accounts and acts as your workers. A company with three workers goes from start to paid in about 3 minutes; **Get paid**, where a demo company hires you, takes about 4.
2. Open the [official payroll's check](https://private-payday.pages.dev/verify/CC7WD4O3HI44SQBERPQTQB5THPBLACNAAQLI2JBYK3FMMLU7D5ZBXYZE/202612). The seven checks run in your browser in a few seconds.
3. On the home page, press **Send the short payment**. It sends a real payment one unit below a signed salary, and the contract refuses it.

With your own Stellar wallet, press **Start a payroll** instead: your companies, team and months open in the [employer dashboard](#dashboards), and invited workers get theirs.

The times were measured with the browser tests; see [EVIDENCE.md](docs/EVIDENCE.md#web-app-flows-up-to-30-december-2026).

## How to run

You need Node.js 22.12 or later, pnpm 12.3.4 or later, and internet access. You do not need Rust, the Stellar CLI, a wallet or any secrets.

```sh
git clone https://github.com/sarinr/private-payday.git
cd private-payday
npm install -g pnpm@12.31.0   # skip if `pnpm --version` is 12.3.4 or later
pnpm install
pnpm demo
```

`pnpm demo` runs a fresh payroll on testnet with real proofs, in about 3 minutes. Five workers join and sign their salaries. A payment one unit short is refused on chain. The employer prepares payday, signs it and drops their keys. An unrelated account pays everyone on payday, and the run is verified.

```
[  31s] 5 workers join with their own auditor keys: every proof is made at once, then the joins are sent one after another...
[  89s] Trying to underpay the last worker by one unit (real proof, submitted to testnet)...
[ 106s]   rejected: Error(Contract, #20) in the transaction's diagnostic events; simulation said Error(Contract, #20)
[ 119s]   the employer and vault keys are dropped; an unrelated account does the rest (signed 31 s before payday)
[ 177s] Done in 2 min 57 s: VERIFIED
```

Then check the official payroll, or any other:

```sh
pnpm verify                     # the official payroll
pnpm verify <vault> <period>    # any month, for example 202612
```

## How it works

```mermaid
flowchart LR
  EVM[EVM testnet] -->|USDC over Circle CCTP V2| V
  E[Employer] -->|offers, opens, funds, signs payday| V[Payroll vault]
  W[Worker] -->|signs salary| V
  A[Anyone or an agent] -->|submits payday| V
  V -->|confidential payment| T[Confidential token]
  T -->|checks proof| P[Verifier]
  W -->|sends privately, withdraws| T
  C[Anyone] -->|checks| V
```

1. **Agree.** The employer offers a hidden salary. The worker opens it, checks it and signs the same commitment.
2. **Open.** The contract lists every worker with a signed salary for the month. The employer can't leave anyone out.
3. **Fund.** The employer locks the total, from Stellar or from an EVM testnet over Circle CCTP V2. The vault checks that the hidden salaries add up to it, without seeing any salary. That is not yet a guarantee that everyone can be paid: step 4 is. See [Limitations](#limitations).
4. **Prepare.** The employer's browser makes every payment, and the employer signs them once. Anyone uploads and checks them against the chain. When all pass, payday is set and can't change: every payment has been checked against the vault's balance.
5. **Pay.** On payday anyone submits the payments. The vault makes each confidential payment itself, and only if it matches the signed salary.
6. **Settle.** The month is `Settled` when everyone on the list is paid. No function sets that status directly.
7. **Spend.** A worker can send part of their hidden balance to another account, with the amount hidden, or withdraw it to their own public account.

A month can also be paid one signed payment at a time, for example when a worker gave up their pay. The contracts' functions, states and errors are in [ARCHITECTURE.md](docs/ARCHITECTURE.md#contracts).

### The match check

A salary `v` is stored as a Pedersen commitment. A confidential payment carries its own commitment to the amount paid, `v'`, with a different blinding value:

```
C_agreed   = v ·G + r_a·H
C_transfer = v'·G + r_t·H
```

The payer publishes `delta = (r_t − r_a) mod q`. The vault accepts the payment only if:

```
C_transfer == C_agreed + delta·H
```

This holds only when `v' = v`, unless someone can break discrete logarithms on the Grumpkin curve, which the token already relies on. The check and the payment happen in one transaction.

## Guides

### Verify a payroll

```sh
pnpm verify                     # the official payroll
pnpm verify <vault> <period>    # any month
pnpm verify --json              # every check, machine-readable
```

The same checks run on the site at `/verify/<vault>/<period>`. They read only from Stellar RPC: no Private Payday server is involved.

| # | Check |
|---|---|
| 1 | The vault runs the published code and was created by the published factory |
| 2 | The token, verifier and verification keys match the deployment, and nobody can change them |
| 3 | Every worker on the list signed their salary |
| 4 | The month was funded, and the signed salaries add up to exactly that total |
| 5 | Every payment equals the signed salary (the match check) |
| 6 | The token moved the money to each worker in the same transaction |
| 7 | Everyone on the list was paid |

| Result | Meaning | Exit code |
|---|---|---|
| `VERIFIED` | Every check passed | 0 |
| `FAILED` | At least one check failed | 1 |
| `INCOMPLETE` | The month is not fully funded or not fully paid | 2 |
| `COULD_NOT_CHECK` | Stellar RPC kept failing to answer, so nothing was concluded | 3 |
| `NO_RUN` | The vault has no payroll for that month | 4 |

A read error never counts as a failed check. Stellar RPC keeps events for about 7 days; after that, check 6 uses the saved copy of the run in `deployments/runs`.

### Dashboards

| Page | For | What it shows |
|---|---|---|
| `/employer` | A wallet that runs a company | Next payday, money locked, team and months, and one button for the next step. The payroll itself opens at `/employer/payroll` |
| `/employee` | A wallet that joined a company | Every company with its status, offers to sign, and the private balance, once per token |
| `/auditor` | Anyone with an access file | What each company paid, by month, with CSV |
| `/demo` | Anyone, no wallet | The same payroll with temporary accounts, or a demo company that pays you |

A connected wallet always has both pages, **Employer** and **Employee**. Connecting never asks for a signature. The page finds companies from what this browser saved, from invite links opened here, and from the last 7 days of events. An employer in a new browser presses **Find my company** and signs one message for each currency. A worker opens their invite link once.

### Give an auditor access

On the employer dashboard, **Make an access file** saves a file encrypted with a password you choose. Send the password separately. The auditor opens the file at `/auditor`; it holds the company's auditor key and the payments this browser has saved, and no key that can move money.

**You can't cancel this access.** Anyone with the file and its password can read every salary the company pays, including future ones. The key is fixed when the company is created.

### Prove a salary

A paid worker presses **Prove my salary** in My pay and gets a file. Whoever receives it checks it at [`/proof`](https://private-payday.pages.dev/proof), where the file is read in the browser and never uploaded, or with:

```sh
pnpm payday proof <file>
```

The check uses only chain data. The file reveals that worker's salary for every month of the agreement, and it can be forwarded; see [PRIVACY.md](docs/PRIVACY.md#salary-proofs).

### Fund from another chain

In the Money step, choose an EVM testnet under **Pay from**. The employer commits the exact total on Stellar, then approves and burns that amount on the EVM chain, with a hook that names the vault. Any Stellar account then delivers it with Circle's forwarder and locks it. A reload at any point continues from what the chains say: nothing is burned, delivered or locked twice.

```sh
pnpm payday fund <vault> <period> --from "Base Sepolia" --evm-key <file>   # --burn <hash> goes on with a transfer already sent
pnpm payday routes      # checks every route Circle lists, read-only
```

Real transfers were made from Base Sepolia. The other routes use the same Circle contracts and were checked on-chain, without a transfer. The results are in [`docs/cctp-routes.json`](docs/cctp-routes.json).

### Let an AI agent run payday

Run this from the repository folder, after `pnpm install`:

```sh
claude mcp add private-payday -- pnpm --silent mcp
```

The MCP server has four tools: `payroll_status`, `verify_payroll`, `check_plan` and `pay_team`. No tool accepts an amount, a recipient, a key or a free-form transaction. An agent can submit payday, but it can't change who is paid or how much, and it can't pay early. It pays fees from a testnet account of its own. [docs/AGENT-TEST.md](docs/AGENT-TEST.md) shows an agent refusing to underpay and then paying a team.

`pnpm demo --leave-for-agent` stops once payday is set, for an agent to pay.

### Wallets

**Connect wallet** opens the Stellar Wallets Kit's picker. It offers the Kit's wallets that sign both transactions and messages, pass the network on, and need no outside project or relay: Varial, xBull (with its extension), Hana, Bitget, Cactus Link, D'CENT, Fordefi, Klever, OneKey and Scopuly.

The wallet flow was tested by hand with Varial: paying a team and getting paid from start to finish; an employer with a paid month coming back; switching accounts in the wallet while the page was open; a new offer that starts in the next month; a worker's page after refreshes; and a declined offer. The other wallets were not tested by hand; they are offered because their modules meet the rules above.

Before sending, the page checks that the wallet signed the transaction it built, with the connected account, and that the key message was signed by that account. A wallet that signed with another account is stopped with a message to switch back. When a wallet can say its current account without a popup, the page also notices a switch while it is open, hides the old account and drops its keys. A wallet that is locked, or on an account that has not been connected to this site, looks the same from outside: the page says so and offers **Connect this account**.

The wallet signs each step that needs its permission. One fixed message, signed twice the first time, creates the keys that hide amounts. The keys stay in the page's memory and are never stored or sent. After a refresh, the page asks for the message again only when a step needs it.

### Use the library

`packages/core` holds the commitments, match check, payments and verification that the CLI, the MCP server and the web app use. This example runs offline:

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

## What stays hidden

| Not published | Public |
|---|---|
| Each salary | Who works for which company, and when they are paid |
| Each payment amount | The payroll total of each month |
| The vault's balance during a payout | The number of workers |
| A worker's hidden balance | Any amount withdrawn |
| The amount of a private send | Who sent to whom, and when |
| Prepared payments (the same hidden data as any payment) | That payday is prepared, and the order and count of payments |

[PRIVACY.md](docs/PRIVACY.md) lists who can decrypt what.

## Deployed contracts

Stellar testnet. Every address is in the deployment files, and `pnpm check:wasm` compares the code hashes with the committed builds. Contract links open Stellar Lab, which shows the verified build; transaction links open Stellar Expert, and the key transactions also link to Horizon's record.

| Contract | Test dollars | Circle testnet USDC |
|---|---|---|
| Payday factory | [`CD4WEQVM…`](https://lab.stellar.org/r/testnet/contract/CD4WEQVMNHGKXMCG6OKLDAZ5KAKDQHR3KJ5LG4UNQ63CCQOGML4TXR5Q) | [`CBPEAZSP…`](https://lab.stellar.org/r/testnet/contract/CBPEAZSP3BKDOWY5OJSMTDYY3XWAG3YU3NNVS523H4O3QZWI4YDCRM57) |
| Confidential token | [`CCIJOEIA…`](https://lab.stellar.org/r/testnet/contract/CCIJOEIAR55F2KS4C46PHM7GMZ3LGPYVAT7X57W7TE3E5G3JNSC2CJL3) | [`CDYGYUKH…`](https://lab.stellar.org/r/testnet/contract/CDYGYUKH2TAQWQZIZBQV34VHLLOS4FKUPNVWA62BFW74NTJF422RTW2G) |
| Proof verifier | [`CD6HYS6G…`](https://lab.stellar.org/r/testnet/contract/CD6HYS6GAADR3LFJI6TFEBLH6HKO5BX5U54UAY6X6UVIU3PWYKTTS5PG) | [`CB5CWWMJ…`](https://lab.stellar.org/r/testnet/contract/CB5CWWMJV2G3G2Q2XM7JDRCYNEJZPSXDE72TNYVXTGUOQQVEF2H6KU2D) |
| Auditor registry | [`CAVENBIW…`](https://lab.stellar.org/r/testnet/contract/CAVENBIWYF4X3NTAC6BLB5HMIQOBYKFVK34CCFGHRJMVFMT3HQRK4AU2) | [`CDDESCPV…`](https://lab.stellar.org/r/testnet/contract/CDDESCPVH2WSWCQXCGAZXQ6QQSUUNA3VS7LHUGAODQ3H2SOZ2XXI2XTS) |
| Money | Payday Test Dollar [`CA57XZGL…`](https://lab.stellar.org/r/testnet/contract/CA57XZGLMEWEPBSQORDZSJYBS4AU3UVWQNYM27DH4EBYFC4QLGYNVQWI) | Circle testnet USDC [`CBIELTK6…`](https://lab.stellar.org/r/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA) |
| All addresses | [`testnet-demo-v02.json`](deployments/testnet-demo-v02.json) | [`testnet-circle-v02.json`](deployments/testnet-circle-v02.json) |

### Official runs

| Run | Check | Key transactions |
|---|---|---|
| Test dollars, December 2026: five workers, a refused underpayment, prepared payday, employer keys dropped, paid by an unrelated account | [Check](https://private-payday.pages.dev/verify/CC7WD4O3HI44SQBERPQTQB5THPBLACNAAQLI2JBYK3FMMLU7D5ZBXYZE/202612) · `pnpm verify` | [refused underpayment](https://stellar.expert/explorer/testnet/tx/10fa22531558fd444625345e2d6910307e5184c2c9b0f27daccab215177b89b5) ([Horizon](https://horizon-testnet.stellar.org/transactions/10fa22531558fd444625345e2d6910307e5184c2c9b0f27daccab215177b89b5)), [employer signs payday](https://stellar.expert/explorer/testnet/tx/5e6698e99a693ae552069ab6f3f8355865942425952a4c0cb3fe198b5c339ccd), [paid by an unrelated account](https://stellar.expert/explorer/testnet/tx/f2d2554a71ab3cd41b1a5db4d7704c32d05c93238100833f082416999755cc15) ([Horizon](https://horizon-testnet.stellar.org/transactions/f2d2554a71ab3cd41b1a5db4d7704c32d05c93238100833f082416999755cc15)) ([rest](https://stellar.expert/explorer/testnet/tx/b047f040f9bc5b754332d44609d448fc06ab467c39d93db199276e8913dbe4d8)) |
| Circle testnet USDC, December 2026: three workers, funded from Stellar | [Check](https://private-payday.pages.dev/verify/CD76L4SNM33UPUO7WRZ2GATW2S4LJGZ4QX6ZN5DOPDROWEVJ32XPA44F/202612) · `pnpm verify CD76L4SNM33UPUO7WRZ2GATW2S4LJGZ4QX6ZN5DOPDROWEVJ32XPA44F 202612` | [fund](https://stellar.expert/explorer/testnet/tx/0810c4dc59c7019268900b97286f8feebcc0a02951adebeabf6a4e519695504f), [worker 1 leaves](https://stellar.expert/explorer/testnet/tx/eec3b9268e18f0b6a679a64cfd9d4165fb1c5d1aa7badd037cf1bb97479ea9a4), [worker 4 joins](https://stellar.expert/explorer/testnet/tx/cf4c8ed1f059f751f44c939504e9eb65c4f242ce05060582007a96c7ec4dcc18) |
| Circle testnet USDC, January 2027: worker 1 left, worker 4 joined, funded from Base Sepolia over CCTP | [Check](https://private-payday.pages.dev/verify/CD76L4SNM33UPUO7WRZ2GATW2S4LJGZ4QX6ZN5DOPDROWEVJ32XPA44F/202701) · `pnpm verify CD76L4SNM33UPUO7WRZ2GATW2S4LJGZ4QX6ZN5DOPDROWEVJ32XPA44F 202701` | [Base Sepolia burn](https://sepolia.basescan.org/tx/0xa41251bbc1d76953bd943c8dd6c31a4581491dfa57bc577291c1736e9ff2274f), [delivery to the vault](https://stellar.expert/explorer/testnet/tx/c8482b1f51c9d30f0a2f86f20c524f4c5bf2b02e3b089c6a4b92687463f5a15b) ([Horizon](https://horizon-testnet.stellar.org/transactions/c8482b1f51c9d30f0a2f86f20c524f4c5bf2b02e3b089c6a4b92687463f5a15b)), [funded from it](https://stellar.expert/explorer/testnet/tx/f74b53dff73d96858295f67e25c87485c3bf1b8245d8b79da9bbd6fba0d6b3e7), [withdrawal](https://stellar.expert/explorer/testnet/tx/4278139bf4530b011e9c3641c75a2bd6920665cee0368187f6968126dbf7200d) |

The Circle testnet USDC employer is `GDMCWGVKITOZMILNRUL6UXQQK3H2ITCLXIG2GFLOUZPZTTQZ3U75Q77V`. Its funding needs a manual step at [Circle's faucet](https://faucet.circle.com). The steps to repeat both runs are in [ARCHITECTURE.md](docs/ARCHITECTURE.md#circle-testnet-usdc-deployment). Earlier deployments, whose check links keep working, are listed in [EVIDENCE.md](docs/EVIDENCE.md#earlier-deployments).

### Verify the contract code

The factory, payroll vault, confidential token and test dollar are built and attested following [SEP-55](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0055.md). CI builds them with `sh scripts/build-contracts.sh`, checks that the result equals the committed wasm, and attests each file with GitHub's build provenance. Each wasm names `source_repo=github:sarinr/private-payday` in its metadata, and every exported item has a doc that explorers show.

```sh
gh attestation verify deployments/wasm/payday_vault.wasm -R sarinr/private-payday
GITHUB_TOKEN=$(gh auth token) pnpm check:build
```

`pnpm check:build` downloads the code each deployed contract runs, reads its `source_repo`, and checks the GitHub attestation for that hash. An attestation shows which repository and CI run built the code; it is not an audit. The verifier and auditor registry are OpenZeppelin example contracts this project did not build, so they are not attested.

[Soroban Verifier](https://sv.blocksmith.co) by 57Blocks rebuilt the same bytes from source for all four deployed contracts. It built the published source archive of the v0.2.0 tag (`private-payday-0.2.0-source.tar.gz` in the [release](https://github.com/sarinr/private-payday/releases/tag/v0.2.0), SHA-256 `5c9fe31e503155c555f62d48902d08ea4f9409a2e64fcebb1ade97f3f173c184`) and got each deployed wasm hash. This is not an audit: it shows that the source and the deployed bytes correspond, not that the code is correct or safe. Stellar Lab shows "Unverified Source Code" next to "Verified Build" because it doesn't check rebuilds.

| Contract | Result | Report |
|---|---|---|
| Factory [CD4WEQVM…](https://lab.stellar.org/r/testnet/contract/CD4WEQVMNHGKXMCG6OKLDAZ5KAKDQHR3KJ5LG4UNQ63CCQOGML4TXR5Q) | [verified](https://results.sv.blocksmith.co/wasms/31f23cfa261b86c43a8131096781026f1a2ca7033bea112163349ad5a93e9736.json) | [report](https://results.sv.blocksmith.co/reports/465b80b2c400f3f81b24c281151c2bb608d1ef902224573fe2d8b2442f22c5d0.json) |
| Payroll vault [CC7WD4O3…](https://lab.stellar.org/r/testnet/contract/CC7WD4O3HI44SQBERPQTQB5THPBLACNAAQLI2JBYK3FMMLU7D5ZBXYZE) | [verified](https://results.sv.blocksmith.co/wasms/84a372e7d3a03af5112b12cbdca11665a98cb917fd4510785ddbd53e1bcc166d.json) | [report](https://results.sv.blocksmith.co/reports/e460ff473f38a2d34553abaefd697d98523447d09942f5dbfaa1b66c3531df98.json) |
| Confidential token [CCIJOEIA…](https://lab.stellar.org/r/testnet/contract/CCIJOEIAR55F2KS4C46PHM7GMZ3LGPYVAT7X57W7TE3E5G3JNSC2CJL3) | [verified](https://results.sv.blocksmith.co/wasms/cecc69dc438907b68901a231a31e9672eced74575ed2157895783fb286ca8861.json) | [report](https://results.sv.blocksmith.co/reports/1851e63960876e9b3af47553504e82c9a7b23bd76106f6802a4bcbb3667f87e5.json) |
| Test dollar [CA57XZGL…](https://lab.stellar.org/r/testnet/contract/CA57XZGLMEWEPBSQORDZSJYBS4AU3UVWQNYM27DH4EBYFC4QLGYNVQWI) | [verified](https://results.sv.blocksmith.co/wasms/24987b34803177370e20b6badab0c9124857e287b320536d0b761d8f1656ef25.json) | [report](https://results.sv.blocksmith.co/reports/1eeef225da5d5b70453fd82cf836637a3d647ccc68926e69d12a24edccef0878.json) |

## Development

```
contracts/      payroll vault, factory, confidential token, test dollar (Rust)
packages/core   cryptography, contract clients, payments, verification (TypeScript)
packages/cli    payday verify, proof, demo, prepare, check, pay, send, fund, routes
packages/mcp    the MCP server for an AI agent
apps/web        static web app (React, Vite)
scripts/        deployment and testnet scripts
deployments/    addresses, built contracts, saved runs
docs/           architecture, privacy, evidence
```

```sh
pnpm test                                        # unit tests of every package, and the MCP server as an agent starts it
pnpm test:live                                   # verification against testnet
pnpm test:contracts                              # needs Rust 1.100.1 and Stellar CLI 30.0.1
pnpm check:wasm                                  # committed builds match the deployments
pnpm --filter @payday/web dev                    # web app on http://localhost:5173
pnpm --filter @payday/web build && pnpm --filter @payday/web build:wallet-test
pnpm --filter @payday/web test:e2e               # quick browser tests, as on every push
pnpm --filter @payday/web test:full              # whole payrolls on testnet, about 10 minutes
```

[AGENTS.md](AGENTS.md) lists every command. [docs/EVIDENCE.md](docs/EVIDENCE.md) links each claim to a test, a command or a transaction.

## Limitations

**Security**

- The code is unaudited and runs on testnet only. Report problems as described in [SECURITY.md](SECURITY.md).
- Contract unit tests use a stub verifier. Real proofs are tested on testnet.
- Losing the vault key locks the money in the vault.
- **"Money locked" is not a guarantee until payday is set.** The contract can't check that a hidden salary is positive. An employer working with a fake worker can add a negative salary. A month can then be funded with less than the honest workers are owed (a total of 1 opens the sum of 100 and -99), or a later month can pay out money meant for an earlier one. Once payday is set, workers are protected: every payment has been checked against the vault's balance, and nothing can change. This can't produce a false `VERIFIED`: a negative salary can never be paid, so its month never settles. A fix needs a proof that each salary is positive, and new contracts. Details are in [ARCHITECTURE.md](docs/ARCHITECTURE.md#negative-salaries).

**Privacy**

- The on-chain proofs are not zero-knowledge. The amounts are not published, but the proofs come with no formal guarantee that they leak nothing about them. See [OpenZeppelin's explanation](https://github.com/OpenZeppelin/stellar-contracts/blob/v0.8.0/packages/confidential/README.md#zero-knowledge-setting).
- The payroll total of each month is public. In a small team it can reveal salaries. When one person joins or leaves, the change in the total is that person's salary, whatever the team size.
- Two offers made to the same worker with version 0.3.0 or earlier, for example after a decline, can reveal the difference between the two amounts. Later offers don't.
- A withdrawal is public. Withdrawing a whole salary reveals it.
- Join requests, addresses, who sent to whom, and prepared payments before payday are public (the payments carry the same hidden data as any payment, not the amounts).
- Workers registered under the default worker auditor (id 0) have their received payments readable by that key's holder. Workers who join through an invite use their own key.
- A salary proof reveals the salary for every month of the agreement to whoever gets the file, and can be forwarded. It does not prove who is showing it.

**Funding**

- Funding from another chain depends on Circle. Real transfers were made from Base Sepolia. The other routes use the same Circle contracts and were checked on-chain, without a transfer. Circle lists EDGE and Injective, but they are not offered; for Arc only the contracts were checked.
- If the page reloads before it saves the hash of a transfer from another chain, and that transfer then fails, the page keeps saying that the transfer isn't visible yet. No money is lost.
- Circle can freeze Circle testnet USDC (its issuer has `auth_revocable` set) but can't claw it back today. A frozen token balance would stop deposits and withdrawals for every vault.
- Getting Circle testnet USDC needs a manual faucet step with a captcha, again after any testnet reset.

**Payday**

- "Every worker" means every worker with a signed salary. The contract can't force an employer to open, fund or finish a month.
- A prepared payday covers only a funded month, and it can't be cancelled or changed once set.
- Someone must submit payday and pay a small network fee: it does not run by itself. The employer can also choose not to prepare one.
- One prepared payday per vault at a time: next month can't be funded until this month's is paid.
- If a worker gave up their pay, or anyone in the month was already paid or reclaimed, that month is paid one signed payment at a time.
- Storing a prepared payday costs rent, paid by whoever uploads it: about 0.022 testnet XLM per worker per day until payday plus 7 days.
- The demo uses a test dollar and a 300-second reclaim delay.
- The contract can withdraw an offer, end an agreement and return unpaid money to the employer, but the app has no buttons for these yet.

**Web app**

- Many companies created, or many workers joining, at the same moment can conflict over the shared auditor id. The client retries up to 8 times; after that, the person has to try again.
- In WebKit (Playwright's Safari engine), the page can crash while proving, mostly when several provers run on one machine. Nothing is sent when that happens; open the page again to go on. Details are in [EVIDENCE.md](docs/EVIDENCE.md#browser-proving).

**Wallets**

- Hidden-amount keys are made and used in the web page, so you trust the page for that. Signing the key message on another site would give that site the keys; the page says to sign it only on private-payday.pages.dev.
- Wallets that sign the key message differently each time can't be used; the page checks this the first time and explains it.
- Only Varial was tried by hand. The other wallets listed under [Wallets](#wallets) were not.
- The key message must be signed as SEP-53 describes. A wallet that signs it another way can't make keys for a new account; it can still open an account whose keys are already registered.
- Most wallets can't tell the page about an account switch without opening a popup. For those, the page finds out when it checks a signature, before anything is sent. Of the offered wallets, the modules of Varial, Cactus Link, D'CENT and Scopuly can; only Varial was tried.
- "Find my company" finds the first company of a wallet in each currency; the app makes one per currency.

**Auditor access**

- An access file can't be cancelled, and it reads future months too.
- The file has only the payments the employer's browser saved. The auditor's page reads newer ones from Stellar for about 7 days; for later months, ask for a new file. When payments are missing, the page says how many and doesn't call the sum a total.
- A payment older than about 7 days can't be read from Stellar again. The page compares it with the contract's record of that payment, and the month's sum with its public total. That doesn't rule out a file in which two workers' amounts were changed and still add up.

**Data**

- Stellar RPC keeps events for about 7 days. After that, check 6 needs a saved copy of the run.
- The web app keeps each balance and the vault's state in the browser after every read, and offers **Download backup** and **Load backup**. A browser with neither a kept state nor a backup can't open money whose events RPC has dropped: the money stays on chain, but the app can't move it until a state is loaded.
- Anyone can send money to a vault. It changes nobody's pay, but the browser must read a private transfer before Stellar RPC drops it, after about 7 days. A wallet employer who opens the unlocked payroll at least once a week keeps the balance readable. Before it locks any money, the app checks that it can read everything in the vault, and stops when it can't.
- If the app can't read a vault and no employer backup opens it, that company can't lock another month from the app. The CLI keeps no state between runs, so it can prepare a payday only while RPC still has every event it needs.
- A temporary account's backup holds its test keys in plain text. A worker in an all-temporary payroll can't continue in another browser: that payroll lives in one tab.
- Contract storage on Stellar has a lifetime. The entries the official runs need were extended on 27 December 2026 to at least 25 February 2027 ([EVIDENCE.md](docs/EVIDENCE.md#deployment)); after that they are archived, and anyone can restore them.

## Credits and licence

Built on OpenZeppelin's [confidential token for Stellar](https://github.com/OpenZeppelin/stellar-contracts/tree/v0.8.0/packages/confidential), the [Stellar Confidential Token SDK](https://github.com/brozorec/stellar-confidential-token-sdk), Nethermind's [UltraHonk verifier for Soroban](https://github.com/NethermindEth/rs-soroban-ultrahonk), Aztec's [Noir](https://github.com/noir-lang/noir) and [bb.js](https://github.com/AztecProtocol/aztec-packages), [Stellar Wallets Kit](https://github.com/Creit-Tech/Stellar-Wallets-Kit) and Circle's [CCTP](https://developers.circle.com/cctp).

[MIT](LICENSE). Third-party notices are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
