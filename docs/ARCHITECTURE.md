# Architecture

Private Payday is confidential payroll on Stellar testnet. Salary amounts are not published, and anyone can check from the blockchain that every worker with an accepted agreement was paid exactly the salary both sides signed. The on-chain proofs are not zero-knowledge; the limits of this privacy are in [PRIVACY.md](PRIVACY.md).

## Components

| Component | What it does |
|---|---|
| `PayrollVault` (`contracts/vault`) | One per company. Holds agreements, runs and the escrow, runs the match check, and pays. It is itself a confidential token account |
| `PaydayFactory` (`contracts/factory`) | Creates companies: registers the company's auditor key, deploys a vault and opens the vault's confidential account, in one transaction. No admin |
| `ConfidentialUSDC` (`contracts/confidential-usdc`) | OpenZeppelin's `ConfidentialToken` (v0.8.0) with `NoHooks` over a SEP-41 asset. No admin functions |
| Verifier and auditor registry | OpenZeppelin's example contracts, unmodified (`contracts/testdata`) |
| `DemoFaucet` (`contracts/demo-faucet`) | "Payday Test Dollar" (PTD), a SEP-41 test token with a mint capped per call (100,000) and per address (1,000,000) |
| `@payday/core` (`packages/core`) | Commitments, sealed terms, match check, payments, withdrawals, contract clients, verification, auditor decryption. No Node-only imports in its main entry |
| `@payday/cli` (`packages/cli`) | `payday verify` and `payday demo` |
| Web app (`apps/web`) | Static app: verify page, "Try to cheat", guest mode with employer, worker (with withdrawal) and auditor screens |
| Scripts (`scripts/`) | Deploy, redeploy, smoke test, roster measurement, keepalive, wasm checks |

The CLI and the web app talk to Stellar RPC directly. There is no server. Saved copies of demo runs and the "Try to cheat" data are committed in `deployments/`.

## Trust

| Party | Trusted for | Not trusted for |
|---|---|---|
| Employer | Opening and funding runs, producing payment proofs | Declaring who was paid, how much, or that a run is complete |
| Worker | Keeping their own key | Anything about other workers |
| Auditor | Keeping the auditor key secret | Moving money (the key cannot) |
| OpenZeppelin contracts and circuits | Token soundness and amount hiding | |

The employer cannot pay more or less than agreed, leave a roster member unpaid and still settle, withdraw the escrow, skip a period, or change a signed salary alone. The contract cannot force an employer to open, fund or finish a run. Verification shows an unfunded or unfinished run as `INCOMPLETE`, and a period with no run as `NO_RUN`.

## Cryptography

Points are on the Grumpkin curve with OpenZeppelin's Pedersen generators `G` and `H`. Two moduli are kept apart: point coordinates live in the BN254 scalar field `r_mod`; blinding values are reduced modulo the Grumpkin group order `q`.

**Agreement.** `r_a` is uniform in `[1, r_mod)` from a CSPRNG, fresh per agreement. `C_agreed = v·G + r_a·H`, where `v` is the salary in 7-decimal units, a multiple of 10 and below 2^127.

**Sealed terms.** The employer seals `(v, r_a)` to the worker's viewing key `PVK_w = vk·H`:

```
e        = random nonzero scalar          R_o = e·H
s        = Poseidon2(13, x(e·PVK_w), y(e·PVK_w))      (OpenZeppelin's ECDH)
sealed_v = v   + Poseidon2(0x50500001, s, nonce)   mod r_mod
sealed_r = r_a + Poseidon2(0x50500002, s, nonce)   mod r_mod
```

The worker computes `s` from `vk·R_o`, opens `(v, r_a)`, and accepts only if `v·G + r_a·H` equals the commitment on chain. The vault stores the sealed terms.

**Match check.** A confidential transfer contains `C_transfer = v'·G + r_t·H`. The employer publishes `delta = (r_t − r_a) mod q`; the vault accepts only `delta < q` and `C_transfer == C_agreed + delta·H`. Equality with `v' ≠ v` would give a relation between `G` and `H` (discrete logarithm on Grumpkin). `r_a` is uniform and secret, so `delta` hides the salary. Anyone who learns `r_t` for a payment can compute `r_a`; only the payer, the worker and the worker's auditor can derive `r_t`.

**Funding.** When a run opens, the vault adds the roster's commitments: `c_sum = Σ C_agreed`. To fund, the employer reveals `total = Σ v` and `r_sum = Σ r_a mod q`; the vault checks `c_sum == total·G + r_sum·H` and pulls exactly `total`. Both values are stored in the run.

**Keys.** The vault's spending key is 32 random bytes made by the employer's client; a contract address cannot sign, so the key must be backed up, and losing it locks the escrow. Each company has an auditor key whose public point is registered when the company is created. Workers registered by the demo and the web app use the default auditor (id 0), whose operator can read every payment those workers receive.

**Proofs.** Transfers and registrations are proved with bb.js 0.87.0, keccak transcript, non-zk flavour, the only kind the on-chain verifier accepts. Every payment uses a fresh random `sigma`.

## Contracts

`soroban-sdk` 28.0.0, OpenZeppelin `stellar-confidential` 0.8.0, target `wasm32v1-none`.

### PaydayFactory

```rust
fn __constructor(e, token, usdc, auditors, vault_wasm: BytesN<32>, reclaim_delay_secs: u64);
fn vault_address(e, employer, salt: BytesN<32>) -> Address;
fn create_company(e, employer, salt, name, auditor_point: BytesN<64>, register_data: Bytes) -> Address; // employer auth
fn is_company(e, vault) -> bool;
fn next_auditor_id(e) -> u32;
fn config(e) -> FactoryConfig;
```

The deploy salt is `sha256(xdr(employer) || salt)`, so nobody can take another employer's vault address. The vault's registration proof is bound to the vault address, so clients call `vault_address` first. Auditor ids start at 1. The factory holds the auditor registry's `manager` role and has no key rotation. Every `create_company` reads and writes the shared auditor counter, and the auditor registry entry for the new id is the only footprint key that depends on it. Two calls built against the same ledger state therefore conflict, and the later one fails on chain with a storage error for a key outside its footprint. `FactoryClient.createCompany` in `@payday/core`, used by the CLI and the web app, retries only that failure, once it is final: after 1 to 3 seconds it simulates again and rebuilds the transaction with the registry entries for the next 8 ids in its footprint, with the same salt and therefore the same vault address, up to 3 attempts in total.

### PayrollVault

```rust
fn open_account(e, register_data: Bytes);                                   // once, in the deploy transaction
fn offer_agreement(e, worker, c_agreed, sealed: SealedTerms, start_period: u32) -> u32;   // employer
fn withdraw_offer(e, agreement_id);                                         // employer
fn accept_agreement(e, agreement_id, c_agreed);                             // worker
fn decline_agreement(e, agreement_id);                                      // worker
fn end_agreement(e, caller, agreement_id, last_period);                     // either party
fn open_run(e, period, pay_by: u64);                                        // employer
fn cancel_run(e, period);                                                   // employer
fn fund_run(e, period, total: i128, r_sum: BytesN<32>);                     // employer
fn settle(e, period, agreement_id, transfer_data: Bytes, delta: BytesN<32>); // anyone
fn release_item(e, period, agreement_id);                                   // worker
fn reclaim_item(e, period, agreement_id, transfer_data, delta);             // employer
fn get_company / get_agreement / get_sealed_terms / live_agreements / get_run / get_items / next_period
```

Rules:

- **Offers.** The worker must be registered on the token and must not be the employer or the vault. Offers plus active agreements are at most `MAX_ACTIVE = 25`. `start_period` is a valid `YYYYMM` after the last opened period.
- **Accept.** The repeated `c_agreed` must equal the stored commitment, and the start period must still be unopened.
- **End.** A worker may choose any last period from the last opened one; an employer only from the next unopened one (and not before the start), so a worker cannot be dropped just before a run opens. A date can only move earlier. A worker's end before the start period ends the agreement at once.
- **Open run.** The first run uses the earliest start period among active agreements (any period if there are none); every later run is the next calendar month. The same first-run rule applies after the first run is cancelled. The contract builds the roster from all active agreements covering the period. An empty roster closes the run as `Settled` with total 0. Reopening a cancelled period increments `reopened`.
- **Cancel run.** Only the latest run, only while `Open` and `now <= pay_by`. Its items and roster are deleted; `roster_len` stays as history; the previous last opened period is restored.
- **Fund run.** `total > 0`, `r_sum < q`, and the funding check. Then the vault pulls `total`, deposits it into its own confidential account and merges.
- **Settle.** Run `Funded`, item `Pending`, `delta < q`, a valid `C_transfer`, and the match check. The vault updates state before calling `confidential_transfer(vault, worker, transfer_data)`; the worker comes from storage. Late payment is allowed. The run becomes `Settled` when every item is settled, or `ClosedIncomplete` when none is pending and at least one was reclaimed.
- **Reclaim.** Allowed after `release_item`, or once `pay_by + reclaim_delay_secs` has passed. Same match check; pays the employer's own confidential account.
- No other function moves funds. The vault is not upgradeable.
- **Storage.** On write, entries with fewer than 29 days left are extended to 30 days. Expired entries are archived and can be restored. Every exported item we wrote carries a `///` doc, so explorers show the interface; this makes the vault wasm 45,303 bytes instead of 27,777 (on-chain code pays rent by size). The code and data are unchanged apart from the SDK's spec marker hashes (`scripts/compare-wasm.ts`).

Errors:

| Code | Name | Code | Name |
|---|---|---|---|
| 1 | `NotEmployer` | 12 | `InvalidPeriod` |
| 2 | `NotWorker` | 13 | `PeriodOutOfOrder` |
| 3 | `AlreadyOpen` | 14 | `PayByInPast` |
| 4 | `AgreementNotFound` | 15 | `RunNotFound` |
| 5 | `InvalidAgreementStatus` | 16 | `InvalidRunStatus` |
| 6 | `CommitmentMismatch` | 17 | `FundingMismatch` |
| 7 | `InvalidCommitment` | 18 | `ItemNotFound` |
| 8 | `WorkerNotRegistered` | 19 | `ItemNotPending` |
| 9 | `TooManyAgreements` | 20 | `PaymentDoesNotMatchAgreement` |
| 10 | `EndTooEarly` | 21 | `ReclaimNotAllowed` |
| 11 | `InvalidScalar` | 22 | `MalformedTransferData` |

Events: `agreement_offered`, `agreement_status`, `run_opened`, `run_funded`, `item_settled`, `item_released`, `item_reclaimed`, `run_closed`. None carries a salary, a blinding value or a key.

### Invariants

Each has a test named after it in `contracts/vault/src/test/invariants.rs`, and the property test checks INV-1 to INV-9 over random action sequences.

| ID | Invariant |
|---|---|
| INV-1 | An item is `Settled` only if its transfer succeeded in the same transaction |
| INV-2 | A settled payment equals the agreed amount exactly |
| INV-3 | A run is `Settled` if and only if every roster item is `Settled` |
| INV-4 | A roster contains every agreement that is active for that period, and no others |
| INV-5 | A funded run received exactly the sum of its agreed amounts |
| INV-6 | An item is settled or reclaimed at most once, never both |
| INV-7 | Vault funds move only through `settle` and `reclaim_item` |
| INV-8 | An accepted commitment never changes |
| INV-9 | Runs cover consecutive months with no gaps |
| INV-10 | No salary, blinding value or key appears in contract events |

### Cost

Measured on Stellar testnet on 23 December 2026: a `settle` with a real proof used 109,383,270 CPU instructions (27% of the 400M limit) and 8,069,748 bytes of memory; its transaction was 16.7 KB. With 25 agreements, local metering of the compiled vault (`cargo test -p payday-factory cost_max_roster`) gives 18.8M CPU for `open_run` and 51.3M for `fund_run`; the test fails if any operation passes 70% of a testnet per-transaction limit.

### Circle testnet USDC deployment

`pnpm exec tsx scripts/deploy.ts --profile testnet-circle` deploys the same wasm, with the same hashes, over Circle testnet USDC instead of the test dollar, and writes `deployments/testnet-circle.json`. It deploys no faucet. The underlying is the Stellar Asset Contract of `USDC` issued by `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`, the testnet issuer on [Circle's list of USDC addresses](https://developers.circle.com/stablecoins/usdc-contract-addresses). The script derives the contract ID from the asset and stops unless it is `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`; it reads the symbol (`USDC`) and decimals (7) from chain. An asset contract is not wasm, so the code checks compare its address with the one derived from code and issuer instead of a hash.

To repeat the two-month run:

1. `pnpm exec tsx scripts/circle-employer.ts` creates the employer account, adds a Circle testnet USDC trustline and stores its key in `.secrets/testnet-circle-employer.json` (mode 600). It prints only the address.
2. Fund that address by hand at https://faucet.circle.com (Stellar testnet, USDC, a captcha). The faucet sends 20 Circle testnet USDC per request, at most one request every 2 hours.
3. `pnpm exec tsx scripts/circle-run.ts` runs 202612 with three workers; the first worker then ends their own agreement with 202612 as the last month (once a run is open, only the worker may end it that early) and a fourth worker joins from 202701; 202701 is opened, funded and paid; the second worker adds a Circle testnet USDC trustline and withdraws 1 Circle testnet USDC. The two months use 18.75 Circle testnet USDC. Both runs are saved in `deployments/runs` and verified.

A testnet reset deletes the employer account and its Circle testnet USDC, so step 2 must be done again by hand.

Circle's issuer account has `auth_revocable` set, `auth_clawback_enabled` and `auth_immutable` not set (read from Horizon on 24 Dec 2026). So Circle can freeze this asset: it can deauthorize any trustline or contract balance of it, including the confidential token's. If it froze the token's balance, deposits and withdrawals would fail, so a funded vault's money could not be paid out to workers' accounts; confidential transfers inside the token move no USDC and would still settle. If it froze an employer's trustline, that employer could not fund a run. Circle cannot claw this asset back today. Because `auth_immutable` is not set, it could set the clawback flag later; on Stellar that flag applies only to trustlines and contract balances created after it is set.

## Salary proof

A worker proves their own salary without a new circuit or contract change. The worker opens `(v, r_a)` from their sealed terms and writes a file (`makeSalaryProof` in `@payday/core`) with the format version, network, factory, vault, period, agreement id, worker address, `v` and `r_a`. `checkSalaryProof` parses it as untrusted input (at most 4,096 bytes, exact fields and formats) and then uses only chain data: the factory must be a known one on the file's network and must have created the vault; the vault must run the published code; the agreement must exist and belong to the named worker; that month's run must have an item for the agreement, for the same worker; `v` must be a valid salary and `v·G + r_a·H` must equal the item's `C_agreed` (`checkTerms`); and the item must be `Settled`. Results: paid, does not match, not paid yet, could not check (RPC), or invalid file. Because `C_agreed` is the same every month, the file proves the salary for every month the agreement covers. See [PRIVACY.md](PRIVACY.md#salary-proofs) for what it reveals.

## Verification

Verification first picks the deployment: it asks each known factory (the test dollar's, then Circle testnet USDC's) whether it created the vault (`selectDeployment`). It never accepts an unknown factory: a vault no known factory created is checked against the default deployment, and check 1 fails with "not created by this project's current factory". If a factory cannot be read, the result is `COULD_NOT_CHECK`.

`verifyRun` in `@payday/core` reads from Stellar RPC and runs seven checks:

| # | Check |
|---|---|
| 1 | The vault's code hash equals the published hash, and `factory.is_company(vault)` is true |
| 2 | The token code, its verifier, auditor registry and underlying asset, the verifier code and the sha256 of its six verification keys match the deployment; the verifier has no admin and no `manager` |
| 3 | Every roster agreement is `Active` or `Ended` with `accepted_at > 0`, for the same worker and commitment as the item |
| 4 | The roster's commitments add up to `c_sum`, the item count equals `roster_len`, and `c_sum == total·G + r_sum·H` |
| 5 | For every settled or reclaimed item, `C_transfer == C_agreed + delta·H` |
| 6 | For every settled item, the token emitted a transfer from the vault to that worker in the settling transaction |
| 7 | The settled count equals the roster length and the run is `Settled` |

Check 6 reads events from RPC, which keeps them for about 7 days: only the vault's `item_settled` events and the token's transfers from the vault, first in the ledgers around the items' `settled_at` times (estimated from the close times of RPC's oldest and latest ledgers), then over the whole RPC window if that misses any. Without them it uses a saved copy of the run's events (`deployments/runs/`, labelled "from saved copy"); with neither it is "not checked" and the result is `VERIFIED (6 of 7 checks)`, never a plain `VERIFIED`.

Reads run in parallel, at most 8 at a time, and each check is reported as soon as its inputs are read; the verdict comes when all are done. Every read is retried. Only a confirmed "not found" is an answer: a missing ledger entry, `Error(Storage, MissingValue)`, or the vault's `AgreementNotFound` (4), `RunNotFound` (15) or `ItemNotFound` (18). Any other error that persists after 3 attempts stops verification with `COULD_NOT_CHECK`; it never becomes a failed check. Network errors of Node and of the browsers ("Failed to fetch", "NetworkError", "Load failed", "Network Error") and timeouts count as temporary.

| Result | When | Exit code |
|---|---|---|
| `VERIFIED` | Every check passed (`VERIFIED (6 of 7 checks)` when only check 6 could not be made) | 0 |
| `FAILED` | A check failed, or there is no payroll vault at the address | 1 |
| `INCOMPLETE` | The run is not funded or not fully paid | 2 |
| `COULD_NOT_CHECK` | A read kept failing; nothing is concluded | 3 |
| `NO_RUN` | Checks 1 and 2 passed and the vault has no run for the period | 4 |

`payday verify` with no arguments checks the official demo run named in `deployments/testnet-demo.json`. It prints the reclaim delay (300 s is labelled a demo setting), the reopened count when above 0, totals with the token's unit, and no amount except the public total.

## Withdrawal

`withdrawToSelf` in `@payday/core` moves part or all of a worker's confidential balance to the worker's own public account. It rebuilds the worker's openings from the token's events (incoming transfers and deposits add to the receiving balance, a merge moves it to spendable, an outgoing transfer or withdrawal sets spendable from its encrypted balance and sigma), checks them against the commitments on chain, calls `merge` when the receiving balance is not empty, and then `withdraw(from, to, amount, data)` with a real proof of the withdraw circuit. The amount is public on chain; withdrawing a whole salary reveals it.

## The demo

`pnpm demo` checks that the committed wasm equals the code on testnet, checks that RPC is healthy and ledgers close, and prices a small state write. It stops with a plain message if a transaction would pass the fee cap or the run would cost more than it can fund. It then creates a company on the 0.2 test-dollar deployment. Five workers make their registration proofs at once and join one after another, each with their own auditor key. The employer offers every salary in one transaction, and each worker checks its sealed terms from chain and accepts, all at once. One payment proof made from random data measures how long a proof takes on this machine. The run opens with payday just after the plan will be signed: funding, the underpayment, every proof and the signature, plus a margin. Before any money moves, the run is cancelled and opened again later if signing would miss payday. The employer funds the run, and one underpayment fails on chain with error 20. The employer prepares and signs the plan, and the employer and vault keys are dropped. An unrelated account uploads, checks and, on payday, pays. The demo saves the run's events, verifies the run and prints the time of each stage. RPC calls and friendbot retry temporary errors; a transaction that loses its sequence number to another one is built again.

## Web app

React and Vite, static files in `apps/web/dist`, served with the headers in `apps/web/public/_headers`: `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`, so proving can use threads, and a Content Security Policy that allows only Stellar RPC, friendbot, `crs.aztec.network`, Circle's attestation service, the funding chains' RPCs and `data:` for connections. Styles come from this site only, plus the hash of an empty inline style: the Stellar Wallets Kit's picker creates an empty `<style>` element and writes its rules through CSSOM. The font is served from `/fonts` and preloaded.

| Screen | What it does |
|---|---|
| `/` and `/verify/:vault/:period` | Runs `verifyRun` in the browser: the seven checks fill in as they finish, then the verdict. "Try to underpay someone" submits a real payment one unit short and shows error 20 |
| `/payroll` | Start: Pay a team or Get paid, with a wallet or temporary accounts (kept in the tab, so a reload returns there). Then four steps, Team, Money, Payday and Paid, whose step always comes from the chain. With temporary accounts, "Viewing as" switches between the employer, each worker and the auditor, and locking the money also prepares payday at once |
| `/join#v=…&i=…` | An invite link: the worker joins with a wallet or a temporary account, waits for the offer, signs or declines, then My pay. A wallet that joined before a reload is recognised from the chain |
| My pay | Balance, payments with their month, Send privately, Withdraw, Prove my salary (each in a dialog) |
| Auditor | Decrypts the vault's payments with the company auditor key, exports CSV |
| `/proof`, `/prover-check`, `/how` | The salary proof checker, a prover self-test, and How it works |

How the pages behave:

- **Wallets.** "Connect wallet" opens the Stellar Wallets Kit's own picker. The Kit keeps which wallet and address were connected, so after a reload the header shows the wallet at once; Varial is checked again without a popup (account, network, locked), the other wallets at their first signature. The keys from the key message stay in memory; a step that needs them shows "Unlock my payroll" or "Unlock my pay". A wallet employer's salaries are kept in the browser encrypted with a key from the signature.
- **Errors.** One error at a time for the whole app, in the footer note of the panel where the action happened, closable, cleared by any new action, an edit, or a change of page, step, role or wallet. It says what happened, whether anything was sent, and one next step; technical text is behind Details. When a signed transaction's result is unknown, the page asks the chain before it shows anything.
- **Never twice.** Activity is kept per vault and account, and writing it never fails an action. A withdrawal or private send records its transaction hash and deadline before it is sent; after a reload, the chain says whether it went through before it can run again. A cross-chain burn records the EVM account's nonce first, so after a reload the burn is found or known not sent.
- **No jumps.** Buttons show a spinner of the same size, or "Approve in wallet"; long actions show their step in the footer note, whose height is reserved; first loads use skeletons of the final size; background refresh keeps the old data. The browser tests fail when a page load or a main button press shifts the layout by more than 0.02.

Proofs run in a Web Worker; bb.js is served intact from `/bb`. Secrets never go into a URL or a log.

## Deployment

`scripts/deploy.ts` deploys from the committed wasm, in this order: test dollar, verifier, the six verification keys from OpenZeppelin v0.8.0 (sha256-checked), the deployer's verifier `manager` role revoked and admin renounced, auditor registry, default worker auditor (id 0), token, vault code, factory, auditor `manager` granted to the factory, the deployer's auditor `manager` role revoked and admin renounced. It reads the roles back and writes `deployments/<profile>.json`. The default auditor's secret is written to `.secrets/` (git-ignored) and never printed.

`pnpm run redeploy:testnet` redeploys after a testnet reset and runs the official demo and the "Try to cheat" preparation. The "Try to cheat" run has one paid worker and one pending item, so it stays `Funded`; its saved underpayment's footprint comes from the paid item's settle with two keys swapped, so no exact payment for the pending item is ever built, and the vault key is discarded.
