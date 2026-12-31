# Architecture

Private Payday is payroll on Stellar testnet. Salary amounts are not published, and anyone can check from the chain that every worker with an accepted agreement was paid exactly the salary both sides signed. The on-chain proofs are not zero-knowledge; the limits of this privacy are in [PRIVACY.md](PRIVACY.md).

## Components

| Component | What it does |
|---|---|
| `PayrollVault` (`contracts/vault`) | One per company. Holds agreements, runs, the escrow and the payday plan, runs the match check, and pays. It is itself a confidential token account |
| `PaydayFactory` (`contracts/factory`) | Creates companies (company auditor key, vault, the vault's confidential account, in one transaction) and lets workers join with their own auditor key. No admin |
| `ConfidentialUSDC` (`contracts/confidential-usdc`) | OpenZeppelin's `ConfidentialToken` (v0.8.0) with `NoHooks` over a SEP-41 asset. No admin functions |
| Verifier and auditor registry | OpenZeppelin's example contracts, unmodified (`contracts/testdata`) |
| `DemoFaucet` (`contracts/demo-faucet`) | "Payday Test Dollar" (PTD), a SEP-41 test token with a mint capped per call (100,000) and per address (1,000,000) |
| `@payday/core` (`packages/core`) | Commitments, sealed terms, match check, payments, payday plans, private sends, withdrawals, cross-chain funding, contract clients, verification, auditor decryption. No Node-only imports in its main entry |
| `@payday/cli` (`packages/cli`) | `payday verify`, `proof`, `demo`, `prepare`, `check`, `pay`, `send`, `fund`, `routes` |
| `@payday/mcp` (`packages/mcp`) | An MCP server with four tools for an AI agent: read the payroll, verify it, check the plan, pay on payday |
| Web app (`apps/web`) | Static app: dashboards for employers, workers and auditors, and a demo with temporary accounts; public check pages; "Try to underpay someone"; salary proof checker |
| Scripts (`scripts/`) | Deploy, redeploy, official runs, keepalive, testnet measurements, wasm and build checks |

The CLI, the MCP server and the web app talk to Stellar RPC directly. There is no Private Payday server. Saved copies of official runs and the "Try to underpay" data are committed in `deployments/`.

## Trust

| Party | Trusted for | Not trusted for |
|---|---|---|
| Employer | Opening and funding runs, producing payment proofs | Declaring who was paid, how much, or that a run is complete |
| Worker | Keeping their own key | Anything about other workers |
| Auditor | Keeping the auditor key secret | Moving money (the key cannot) |
| Whoever submits payday (anyone, or an agent) | Paying the network fee | Choosing who is paid, how much, or when (the armed plan and `pay_by` fix all three) |
| OpenZeppelin contracts and circuits | Token soundness and amount hiding | |
| Circle (Circle testnet USDC, CCTP) | Issuing the asset, attesting cross-chain burns | |

The employer cannot pay a worker more or less than agreed, leave a roster member unpaid and still settle, skip a period, or change a signed salary alone. Money leaves the vault only as a payment that matches an agreement, but until payday is set that does not protect the workers of a funded month from an employer who works with a fake worker: see [Negative salaries](#negative-salaries). The contract cannot force an employer to open, fund or finish a run. Verification shows an unfunded or unfinished run as `INCOMPLETE`, and a period with no run as `NO_RUN`.

## Cryptography

Points are on the Grumpkin curve with OpenZeppelin's Pedersen generators `G` and `H`. Two moduli are kept apart: point coordinates live in the BN254 scalar field `r_mod`; blinding values are reduced modulo the Grumpkin group order `q`.

**Agreement.** `r_a` is in `[1, r_mod)`. For temporary accounts and the CLI it is random. A wallet employer derives it from the wallet signature, the vault, the worker, the number of agreements the worker already has in the vault, and the amount, so it can be rebuilt by typing the salary again. Two offers with different amounts never share an `r_a`, not even when the first transaction failed: the difference of their commitments would be `(v2 − v1)·G`, which anyone can solve by guessing. Up to version 0.3.0, `r_a` depended only on the vault and the worker, so two offers made then to the same worker can reveal the difference between their amounts. The app still opens those agreements. `C_agreed = v·G + r_a·H`, where `v` is the salary in 7-decimal units, a multiple of 10 and below 2^127. The clients check this range; the contract can't.

**Sealed terms.** The employer seals `(v, r_a)` to the worker's viewing key `PVK_w = vk·H`:

```
e        = random nonzero scalar          R_o = e·H
s        = Poseidon2(13, x(e·PVK_w), y(e·PVK_w))      (OpenZeppelin's ECDH)
sealed_v = v   + Poseidon2(0x50500001, s, nonce)   mod r_mod
sealed_r = r_a + Poseidon2(0x50500002, s, nonce)   mod r_mod
```

The worker computes `s` from `vk·R_o`, opens `(v, r_a)`, and accepts only if `v·G + r_a·H` equals the commitment on chain. The vault stores the sealed terms.

**Match check.** A confidential transfer contains `C_transfer = v'·G + r_t·H`. The payer publishes `delta = (r_t − r_a) mod q`; the vault accepts only `delta < q` and `C_transfer == C_agreed + delta·H`. Equality with `v' ≠ v` would give a relation between `G` and `H` (discrete logarithm on Grumpkin). `r_a` is uniform and secret, so `delta` hides the salary. Anyone who learns `r_t` for a payment can compute `r_a`; only the payer, the worker and the worker's auditor can derive `r_t`.

**Funding.** When a run opens, the vault adds the roster's commitments: `c_sum = Σ C_agreed`. To fund, the employer reveals `total = Σ v` and `r_sum = Σ r_a mod q`; the vault checks `c_sum == total·G + r_sum·H` and takes exactly `total`. Both values are stored in the run. The check proves that the hidden salaries add up to `total`, not that each of them is positive.

### Negative salaries

`offer_agreement` checks only that a commitment is a valid point. A commitment to `−99` is one too, so the contract can't check that a hidden salary is positive. A worker's own app refuses to sign such an offer, but an employer working with a fake worker can add it. Then:

- a month can be `Funded` with less than the honest workers are owed: a total of 1 opens the sum of 100 and −99;
- a later month can pay out money meant for an earlier one: with fake salaries of 200 and −399 beside honest ones of 100 and 100, a total of 1 funds the month, and the 200 is then paid from the vault's whole balance.

What still holds:

- **Workers are protected once payday is set.** Arming a plan checks a real proof for every payment of the month, one after the other, from the vault's balance. A proof exists only for amounts from 0 to 2^127, so a plan with a negative item can't be armed, and an armed plan is always covered. Nothing can change the vault's balance until it is paid. Before that, "money locked" is not a guarantee.
- **No false `VERIFIED`.** A negative salary can never be paid, so its month never settles.
- Every payment still equals the salary that its worker signed.

A fix needs a proof that each salary is positive when it is offered or signed, and new contracts. It is not part of this version. The comments in the contract source, which explorers show, describe the intended rule: where they say that a run is funded with the sum of its salaries, read them with this limit.

**Keys.** The vault's spending key comes from the employer's client: random for temporary accounts and the CLI, derived from the wallet signature for a wallet employer. A contract address cannot sign, so losing the key locks the escrow. Each company has an auditor key whose public point is registered when the company is created. Each worker who joins registers their own auditor key, one per account, never replaceable.

**Keys from a wallet.** A wallet signs one fixed message naming the app, network, token contract, purpose and version. HKDF-SHA256 turns the signature into separate keys by label: the account, the auditor, the company salt, the vault, the company auditor, and each salary's `r_a`. The signature and the keys stay in the page's memory; the first time, the message is signed twice and the signatures compared.

**Proofs.** Transfers, withdrawals and registrations are proved with bb.js 0.87.0, keccak transcript, non-zk flavour, the only kind the on-chain verifier accepts. Every payment uses a fresh random `sigma`.

## Contracts

`soroban-sdk` 28.0.0, OpenZeppelin `stellar-confidential` 0.8.0, target `wasm32v1-none`. Every exported item we wrote carries a `///` doc, so explorers show the interface. The code is not upgradeable.

### PaydayFactory

| Function | Who may call | What it does |
|---|---|---|
| `__constructor(token, usdc, auditors, vault_wasm, reclaim_delay_secs, verifier)` | deployer, once | Fixes the token, asset, registry, vault code, reclaim delay and verifier for every vault |
| `vault_address(employer, salt)` | anyone | The vault address a company will get |
| `create_company(employer, salt, name, auditor_point, register_data)` | employer | Registers the company auditor key, deploys the vault, opens its confidential account and sets its plan checks |
| `join(worker, vault, invite_id, auditor_point, register_data)` | the worker, one approval | Own auditor key, token account and join request in one transaction |
| `register_auditor(account, point)` | the account | Registers the account's own auditor key under the next id |
| `auditor_of(account)` | anyone | That id, if any |
| `is_company(vault)`, `next_auditor_id()`, `config()`, `checks()` | anyone | Whether the factory created a vault; the next auditor id; its configuration; the verifier and the token's address field |

The deploy salt is `sha256(xdr(employer) || salt)`, so nobody can take another employer's vault address. The vault's registration proof is bound to the vault address, so clients call `vault_address` first. Auditor ids start at 1; the factory holds the auditor registry's `manager` role and has no key rotation.

`create_company`, `join` and `register_auditor` read and write one shared auditor counter, and the registry entry for the new id is the only footprint key that depends on it. Two calls built against the same ledger state therefore conflict: the later one fails on chain, with a storage error for a key outside its footprint, or with `Error(Auth, InvalidAction)` when its signed authorisation names an id someone else took. `FactoryClient` in `@payday/core` retries only that failure, once it is final, with random, growing delays: `create_company` up to 3 attempts, with the registry entries for the next 8 ids in its footprint and the same salt (so the same vault address); `join` up to 8 attempts, and a retry cannot register twice.

Factory errors: 1 `AuditorAlreadyRegistered`, 2 `NotACompany`.

### PayrollVault

| Function | Who may call | What it does |
|---|---|---|
| `open_account(register_data)`, `init_checks(verifier, auditors, addr_f)` | the factory, once, in the creation transaction | Opens the vault's confidential account; sets what it needs to check plans |
| `offer_agreement(worker, c_agreed, sealed, start_period)`, `offer_agreements(offers)` | employer | One offer, or up to 25 in one transaction |
| `withdraw_offer(id)` | employer | Takes back an offer not yet accepted |
| `accept_agreement(id, c_agreed)`, `decline_agreement(id)` | worker | Signs the same commitment, or declines |
| `end_agreement(caller, id, last_period)` | either party | Sets the last month |
| `request_join(worker, invite_id)` | the worker | Asks to join through an invite. Grants nothing. At most 5 accounts per invite, kept 7 days |
| `open_run(period, pay_by)`, `cancel_run(period)` | employer | Opens the month (the contract builds the roster), or cancels it before `pay_by` |
| `fund_run(period, total, r_sum)` | employer | Funds the run from the employer's balance |
| `commit_funding(period, total, r_sum)` | employer | Commits the exact total for funding from the vault's own balance |
| `fund_from_balance(period)` | anyone | Funds a committed run once the vault's plain balance covers it (a cross-chain transfer) |
| `sweep_surplus(amount)` | employer | Sends plain balance beyond committed totals to the employer. Never the confidential escrow |
| `sign_plan(period, ids, hashes)` | employer | Starts a payday plan for a funded run: every item once, in order, with `sha256(transfer_data ‖ delta)` per payment |
| `upload_plan(uploads)`, `check_plan(n)` | anyone | Stores payments that match the signed hashes; checks the next `n` as the token will, and arms the plan after the last |
| `pay_plan(n)` | anyone, on or after `pay_by` | Pays the next `n` payments of an armed plan |
| `discard_plan(caller)` | employer before arming; anyone after `pay_by` if not armed | Removes an unarmed plan |
| `settle(period, id, transfer_data, delta)` | employer until `pay_by` for a run with a discarded plan; otherwise anyone | Pays one item, the ordinary way |
| `release_item(period, id)` | worker | Gives up their item for the month |
| `reclaim_item(period, id, transfer_data, delta)` | employer | Takes back an unpaid item after release or after `pay_by + reclaim_delay_secs` |
| `get_company`, `get_agreement`, `get_sealed_terms`, `live_agreements`, `get_run`, `get_items`, `next_period`, `get_joins`, `get_commitment`, `get_surplus`, `get_plan`, `plan_discarded`, `get_checks` | anyone | Views |

Rules:

- **Offers.** The worker must be registered on the token and must not be the employer or the vault. Offers plus active agreements are at most `MAX_ACTIVE = 25`. `start_period` is a valid `YYYYMM` after the last opened period.
- **Accept.** The repeated `c_agreed` must equal the stored commitment, and the start period must still be unopened.
- **End.** A worker may choose any last period from the last opened one; an employer only from the next unopened one (and not before the start), so a worker cannot be dropped just before a run opens. A date can only move earlier. A worker's end before the start period ends the agreement at once.
- **Open run.** The first run uses the earliest start period among active agreements (any period if there are none); every later run is the next calendar month. The same first-run rule applies after the first run is cancelled. The contract builds the roster from all active agreements covering the period. An empty roster closes the run as `Settled` with total 0. Reopening a cancelled period increments `reopened`.
- **Cancel run.** Only the latest run, only while `Open` and `now <= pay_by`. Its items, roster and funding commitment are deleted; `roster_len` stays as history; the previous last opened period is restored. A reopened run can have a different roster, so it needs a new commitment.
- **Fund run.** `total > 0`, `r_sum < q`, and the funding check. The vault takes `total`, deposits it into its own confidential account and merges. `fund_run` also deletes a commitment for its run: money that arrived for it becomes surplus.
- **Settle.** Run `Funded`, item `Pending`, `delta < q`, a valid `C_transfer`, and the match check. The vault updates state before calling `confidential_transfer(vault, worker, transfer_data)`; the worker comes from storage. Late payment is allowed. The run becomes `Settled` when every item is settled, or `ClosedIncomplete` when none is pending and at least one was reclaimed.
- **Reclaim.** Allowed after `release_item`, or once `pay_by + reclaim_delay_secs` has passed. Same match check; pays the employer's own confidential account.
- No other function moves funds.

### Payday plans

```mermaid
stateDiagram-v2
    [*] --> NoPlan
    NoPlan --> Signed: sign_plan (employer; run Funded, nothing paid, released or reclaimed; pay_by within 90 days)
    Signed --> Signed: upload_plan (anyone, matching hashes) / check_plan (anyone, in order)
    Signed --> NoPlan: discard_plan (employer, or anyone after pay_by)
    Signed --> Armed: check_plan passes the last payment (plan_armed event)
    Armed --> Armed: pay_plan before the last payment (anyone, on or after pay_by)
    Armed --> NoPlan: pay_plan pays the last payment (plan_paid event)
```

- While a plan exists, Signed or Armed, `sign_plan`, `fund_run`, `fund_from_balance`, `settle` and `reclaim_item` are refused for every run with `PlanActive`, and `release_item` for items of the planned run. The vault's spendable balance changes only through these functions, and a stranger's `merge` of the vault's account fails because the vault must authorize it. Deposits from anyone stay allowed: they reach the vault's receiving balance, which no prepared payment uses.
- An armed plan can only be paid. Nobody can change, discard or reorder it, the employer included.
- `discard_plan` records that the run had a plan (`plan_discarded(period)`). Its payments were uploaded, so they are public and still valid against the vault's balance. Until the run's `pay_by`, `settle` for that run needs the employer's signature, so nobody can pay early against the employer's decision or block a new plan. From `pay_by` on, `settle` is open to anyone, as for every run.
- A month can use a plan only if nobody in it has been paid, reclaimed or has given up their item. Otherwise it is paid the ordinary way, one signed payment at a time; the app explains this and offers it.

**Plan checks use the token's own contracts.** The token stores its verifier, auditor registry and address field and has no getter for them; `check_plan` uses the ones the factory gave the vault. If they differed, a plan could be armed and never be payable. So the deploy script reads the token's ledger entry and stops, before the factory gets the registry role, if `checks()` or `config()` differ; `pnpm check:build` repeats that comparison; and verification compares the vault's `get_checks()` with the token's stored values (a mismatch fails check 2; a read error is "could not check").

### Storage

- On write, entries with fewer than 29 days left are extended to 30 days.
- `sign_plan` and `upload_plan` keep everything paying the plan reads alive until `pay_by` plus 7 days, counted at 4 seconds per ledger: the plan, its payments, the run, the roster, the items and the vault instance, capped at the network's maximum lifetime. `pay_by` may be at most 90 days ahead.
- Archived entries can be restored by anyone, and Protocol 23 restores them automatically inside the transaction that reads them, including the token's account entries, which the vault cannot extend. The contract tests `expiry` and `plan_pays_after_storage_expires_and_is_restored` pay after expiry, emulated by the local host.
- Payment data is not deleted after paying: deleting costs a write and Soroban refunds no rent.
- `pnpm keepalive:testnet` extends everything verification reads for the official runs and the underpay target, in every known deployment (see [EVIDENCE.md](EVIDENCE.md#deployment) for the dates).
- The docs make the vault wasm 45,303 bytes instead of 27,777 (on-chain code pays rent by size). The code and data are unchanged apart from the SDK's spec marker hashes (`scripts/compare-wasm.ts`).

### Errors

| Code | Name | Code | Name | Code | Name |
|---|---|---|---|---|---|
| 1 | `NotEmployer` | 14 | `PayByInPast` | 27 | `PlanNotComplete` |
| 2 | `NotWorker` | 15 | `RunNotFound` | 28 | `PlanHashMismatch` |
| 3 | `AlreadyOpen` | 16 | `InvalidRunStatus` | 29 | `PlanNotUploaded` |
| 4 | `AgreementNotFound` | 17 | `FundingMismatch` | 30 | `PlanBadProof` |
| 5 | `InvalidAgreementStatus` | 18 | `ItemNotFound` | 31 | `BeforePayday` |
| 6 | `CommitmentMismatch` | 19 | `ItemNotPending` | 32 | `PayByTooFar` |
| 7 | `InvalidCommitment` | 20 | `PaymentDoesNotMatchAgreement` | 33 | `NoCommitment` |
| 8 | `WorkerNotRegistered` | 21 | `ReclaimNotAllowed` | 34 | `InsufficientBalance` |
| 9 | `TooManyAgreements` | 22 | `MalformedTransferData` | 35 | `ChecksAlreadySet` |
| 10 | `EndTooEarly` | 23 | `PlanActive` | 36 | `ChecksNotSet` |
| 11 | `InvalidScalar` | 24 | `NoPlan` | 37 | `JoinFull` |
| 12 | `InvalidPeriod` | 25 | `PlanArmed` | 38 | `InvalidOfferList` |
| 13 | `PeriodOutOfOrder` | 26 | `PlanNotArmed` | 39 | `InvalidAmount` |

Vault events: `agreement_offered`, `agreement_status`, `run_opened`, `run_funded`, `item_settled`, `item_released`, `item_reclaimed`, `run_closed`, `plan_signed`, `plan_uploaded`, `plan_armed`, `plan_paid`, `plan_discarded`, `funding_committed`, `surplus_swept`, `join_requested`. Factory events: `company_created`, `auditor_registered`. None carries a salary, a blinding value or a key.

### Invariants

Each has a test named after it in `contracts/vault/src/test/invariants.rs`, and the property test checks INV-1 to INV-9 over random action sequences.

| ID | Invariant |
|---|---|
| INV-1 | An item is `Settled` only if its transfer succeeded in the same transaction |
| INV-2 | A settled payment equals the agreed amount exactly |
| INV-3 | A run is `Settled` if and only if every roster item is `Settled` |
| INV-4 | A roster contains every agreement that is active for that period, and no others |
| INV-5 | A funded run received exactly the total that its agreed amounts add up to. An agreed amount can be negative ([Negative salaries](#negative-salaries)), so this does not mean that every worker can be paid |
| INV-6 | An item is settled or reclaimed at most once, never both |
| INV-7 | Escrow moves only by settling an item (`settle` or `pay_plan`) or through `reclaim_item`. The vault has one balance for all its runs |
| INV-8 | An accepted commitment never changes |
| INV-9 | Runs cover consecutive months with no gaps |
| INV-10 | No salary, blinding value or key appears in contract events |

### Cost

Measured on Stellar testnet on 23 December 2026: a `settle` with a real proof used 109,383,270 CPU instructions (27% of the 400M limit) and 8,069,748 bytes of memory; its transaction was 16.7 KB. With 25 agreements, local metering of the compiled vault (`cargo test -p payday-factory cost_max_roster`) gives 18.8M CPU for `open_run` and 51.3M for `fund_run`; the test fails if any operation passes 70% of a testnet per-transaction limit. A plan upload batch fits 8 payments in one transaction. Storing a plan costs rent, paid by whoever uploads: about 0.022 testnet XLM per payment per day until `pay_by` plus 7 days.

## Funding from another chain

`packages/core/src/cctp.ts` holds one table of 23 EVM testnet routes over Circle CCTP V2, each checked on chain by `scripts/cctp-routes.ts` (read-only; it writes [`cctp-routes.json`](cctp-routes.json)). Circle lists EDGE and Injective, but they are not offered; for Arc the burn could not be simulated, so only its contracts were checked.

1. The employer commits the exact total on Stellar (`commit_funding`).
2. The employer's EVM wallet approves exactly the amount and calls `depositForBurnWithHook`. The mint recipient and destination caller are Circle's forwarder on Stellar, and the hook names the vault. The page checks the route, fee and recipients again just before the signature.
3. Circle attests the burn. Any Stellar account calls the forwarder's `mint_and_forward`, which delivers the USDC to the vault.
4. Any account calls `fund_from_balance`; the vault funds the run from its plain balance.

Fast transfers are used where a chain offers them; the fee is quoted from Circle's API, and `maxFee` is twice the quote, always below the amount. If the fee rises above the one on the screen, the page stops before the burn and shows the new one. A standard transfer has no fee but waits for the chain's finality. Before the burn, the page keeps the EVM account's nonce and block, the amount and the payroll month, so after a reload it finds the burn in TokenMessenger's logs (this account, USDC, amount, Circle's forwarder and the vault in the hook) or knows none was sent: nothing is burned, delivered or funded twice. A transfer funds the month it was sent for. The burn's receipt is checked: a reverted burn moved nothing, and is forgotten. If Circle takes longer than the route usually does (10 minutes for a fast transfer, an hour or more for a standard one), the page says that the money is on its way and offers to check again; the CLI says how to go on with `--burn <hash>`.

## Circle testnet USDC deployment

`pnpm exec tsx scripts/deploy.ts --profile testnet-circle-v02` deploys the same wasm, with the same hashes, over Circle testnet USDC instead of the test dollar. It deploys no faucet. The underlying is the Stellar Asset Contract of `USDC` issued by `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`, the testnet issuer on [Circle's list of USDC addresses](https://developers.circle.com/stablecoins/usdc-contract-addresses). The script derives the contract ID from the asset and stops unless it is `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`; it reads the symbol (`USDC`) and decimals (7) from chain. An asset contract is not wasm, so the code checks compare its address with the one derived from code and issuer instead of a hash.

To repeat the official two-month run:

1. `pnpm exec tsx scripts/circle-employer.ts --v02` creates the employer account, adds a Circle testnet USDC trustline and stores its key in `.secrets/` (mode 600). It prints only the address.
2. Fund that address by hand at https://faucet.circle.com (Stellar testnet, USDC, a captcha). The faucet sends 20 Circle testnet USDC per request, at most one request every 2 hours.
3. `EVM_KEY_FILE=<file> pnpm exec tsx scripts/circle-run.ts`, with a Base Sepolia key file holding USDC and ETH. December has three workers and is funded from Stellar; worker 1 then ends their own agreement with December as the last month and worker 4 joins from January; January's roster, built by the contract, is checked, and the month is funded from Base Sepolia over CCTP; worker 2 withdraws 1 Circle testnet USDC. Both runs are saved in `deployments/runs` and verified.

A testnet reset deletes the employer account and its Circle testnet USDC, so step 2 must be done again by hand.

Circle's issuer account has `auth_revocable` set, `auth_clawback_enabled` and `auth_immutable` not set (read from Horizon on 24 Dec 2026). So Circle can freeze this asset: it can deauthorize any trustline or contract balance of it, including the confidential token's. If it froze the token's balance, deposits and withdrawals would fail, so a funded vault's money could not be paid out to workers' accounts; confidential transfers inside the token move no USDC and would still settle. If it froze an employer's trustline, that employer could not fund a run. Circle cannot claw this asset back today. Because `auth_immutable` is not set, it could set the clawback flag later; on Stellar that flag applies only to trustlines and contract balances created after it is set.

## Salary proof

A worker proves their own salary without a new circuit or contract change. The worker opens `(v, r_a)` from their sealed terms and writes a file (`makeSalaryProof` in `@payday/core`) with the format version, network, factory, vault, period, agreement id, worker address, `v` and `r_a`. `checkSalaryProof` parses it as untrusted input (at most 4,096 bytes, exact fields and formats) and then uses only chain data: the factory must be a known one on the file's network and must have created the vault; the vault must run the published code; the agreement must exist and belong to the named worker; that month's run must have an item for the agreement, for the same worker; `v` must be a valid salary and `v·G + r_a·H` must equal the item's `C_agreed`; and the item must be `Settled`. Results: paid, does not match, not paid yet, could not check (RPC), or invalid file. Because `C_agreed` is the same every month, the file proves the salary for every month the agreement covers. See [PRIVACY.md](PRIVACY.md#salary-proofs) for what it reveals.

## Verification

Verification first picks the deployment: it asks each known factory whether it created the vault (`selectDeployment`). It never accepts an unknown factory: a vault no known factory created is checked against the default deployment, and check 1 fails with "not created by this project's current factory". If a factory cannot be read, the result is `COULD_NOT_CHECK`. The known deployments include the earlier ones in [EVIDENCE.md](EVIDENCE.md#earlier-deployments), so old check links keep working.

`verifyRun` in `@payday/core` reads from Stellar RPC and runs seven checks:

| # | Check |
|---|---|
| 1 | The vault's code hash equals the published hash, and `factory.is_company(vault)` is true |
| 2 | The token code, its verifier, auditor registry and underlying asset, the verifier code and the sha256 of its six verification keys match the deployment; the verifier has no admin and no `manager`; the vault checks plans with the token's own verifier, registry and address field |
| 3 | Every roster agreement is `Active` or `Ended` with `accepted_at > 0`, for the same worker and commitment as the item |
| 4 | The roster's commitments add up to `c_sum`, the item count equals `roster_len`, and `c_sum == total·G + r_sum·H`. For a month that is not paid yet, this alone does not prove that everyone can be paid |
| 5 | For every settled or reclaimed item, `C_transfer == C_agreed + delta·H` |
| 6 | For every settled item, the token emitted a transfer from the vault to that worker in the settling transaction |
| 7 | The settled count equals the roster length and the run is `Settled` |

Check 6 reads events from RPC, which keeps them for about 7 days: only the vault's `item_settled` events and the token's transfers from the vault, first in the ledgers around the items' `settled_at` times, then over the whole RPC window if that misses any. Without them it uses a saved copy of the run's events (`deployments/runs/`, labelled "from saved copy"); with neither it is "not checked" and the result is `VERIFIED (6 of 7 checks)`, never a plain `VERIFIED`.

Reads run in parallel, at most 8 at a time, and each check is reported as soon as its inputs are read. Every read is retried. Only a confirmed "not found" is an answer: a missing ledger entry, `Error(Storage, MissingValue)`, or the vault's `AgreementNotFound` (4), `RunNotFound` (15) or `ItemNotFound` (18). Any other error that persists after 3 attempts stops verification with `COULD_NOT_CHECK`; it never becomes a failed check.

| Result | When | Exit code |
|---|---|---|
| `VERIFIED` | Every check passed (`VERIFIED (6 of 7 checks)` when only check 6 could not be made) | 0 |
| `FAILED` | A check failed, or there is no payroll vault at the address | 1 |
| `INCOMPLETE` | The run is not funded or not fully paid | 2 |
| `COULD_NOT_CHECK` | A read kept failing; nothing is concluded | 3 |
| `NO_RUN` | Checks 1 and 2 passed and the vault has no run for the period | 4 |

`payday verify` with no arguments checks the official run named in `deployments/testnet-demo-v02.json`. It prints the reclaim delay (300 s is labelled a demo setting), the reopened count when above 0, totals with the token's unit, and no amount except the public total.

## Private send and withdrawal

`sendPrivately` in `@payday/core` merges the receiving balance if needed, then makes a confidential transfer to another registered account: the amount is hidden, the two addresses and the time are public. The transfer is encrypted to the sender's own auditor and the recipient's auditor, not the company's.

`withdrawToSelf` moves part or all of a worker's confidential balance to the worker's own public account: `merge` when the receiving balance is not empty, then `withdraw(from, to, amount, data)` with a real proof. The amount is public; withdrawing a whole salary reveals it.

A vault's balance is opened the same way (`readVaultState`), with what it received and did not merge yet kept apart: anyone can send money to a vault, and the next funding merges it. RPC forgets such a transfer after about 7 days, so while a wallet employer's payroll is open and unlocked, the page reads and keeps the vault's state once per visit and again when its balance on chain changes (looked at every minute), quietly. Before any money moves, from Stellar or another chain, the page reads the vault again. When its spendable or receiving balance can't be opened, it stops before the first approval and offers to load the employer backup; a read error is said to be one. A read never replaces a newer state, or one that opens more.

Both start from the account's openings: a saved state plus only the events since it, or every event RPC still keeps (`readAccountState`). Incoming transfers and deposits add to the receiving balance, a merge moves it to spendable, and an outgoing transfer or withdrawal sets spendable from its encrypted balance and sigma. The result is checked against the commitments on chain before it is used.

## The demo

`pnpm demo` checks that the committed wasm equals the code on testnet, that RPC is healthy and ledgers close, and prices a small state write. It stops with a plain message if a transaction would pass the fee cap or the run would cost more than it can fund. It then creates a company on the test dollar deployment. Five workers make their registration proofs at once and join one after another, each with their own auditor key. The employer offers every salary in one transaction, and each worker checks its sealed terms from chain and accepts. One payment proof made from random data measures how long a proof takes on this machine. The run opens with payday just after the plan will be signed: funding, the underpayment, every proof and the signature, plus a margin. Before any money moves, the run is cancelled and opened again later if signing would miss payday. The employer funds the run, and one underpayment fails on chain with error 20. The employer prepares and signs the plan, and the employer and vault keys are dropped. An unrelated account uploads, checks and, on payday, pays. The demo saves the run's events, verifies the run and prints the time of each stage.

## Web app

React and Vite, static files in `apps/web/dist`, served with the headers in `apps/web/public/_headers`: `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`, so proving can use threads, and a Content Security Policy that allows only Stellar RPC, friendbot, `crs.aztec.network`, Circle's attestation and fee APIs, the funding chains' RPCs and `data:` for connections. Styles come from this site only, plus the hash of an empty inline style: the Stellar Wallets Kit's picker creates an empty `<style>` element and writes its rules through CSSOM. The font and the wallet logos are served from this site.

| Screen | What it does |
|---|---|
| `/` | The official run's live check, and "Try to underpay someone", which submits a real payment one unit short and shows error 20 |
| `/check`, `/verify/:vault/:period` | Runs `verifyRun` in the browser: the seven checks fill in as they finish, then the verdict. `/verify/:vault` opens the latest month |
| `/employer` | A wallet's company from public data: next payday, money locked, team, months, and one button for the next step. "Give an auditor access". Without a company: create one, or find one with the key message |
| `/employer/payroll` | Team, Money, Payday and Paid, whose step always comes from the chain |
| `/employee` | The companies the wallet joined, with their status; offers to sign or decline; My pay, once per token. Without a company: open an invite |
| `/auditor` | Opens access files: companies, months, workers, amounts, totals, transactions, CSV. No wallet, nothing that pays |
| `/demo` | The same payroll with temporary accounts, where "Viewing as" switches between the employer, each worker and the auditor; or a demo company that pays a temporary account or your wallet |
| `/dashboard` | After connecting: opens the page of the role that was found, or the one used last. With no company, two choices: Pay a team, or Get paid |
| `/payroll`, `/guest` | Old addresses: a wallet's dashboard, or the demo |
| `/join#v=…&i=…` | An invite link (only the vault and a random invite id). A wallet joins and goes on in `/employee`; a temporary account signs or declines and gets paid here |
| My pay | Balance, payments by month and type, Send privately, Withdraw, Prove my salary, Activity, Download and Load backup |
| `/proof`, `/prover-check`, `/how` | The salary proof checker, a prover self-test, and How it works |

How the pages behave:

- **Finding companies.** Connecting asks for no signature. The page takes candidates from what this browser saved for the address, from invite links opened here, and from recent `company_created`, `agreement_offered` and `join_requested` events that name the address. It keeps only vaults that one of our factories created. When a read fails and nothing is known, it says so and offers Try again. "Find my company" signs one key message per currency, because the message names the token, and looks at the one address the company can have.
- **Accounts and areas.** Per address and network, the browser saves only vault, factory and the last role. The keys, the payroll and its salaries leave the page's memory when the wallet disconnects or moves to another account, and the page loads again, so no step of the old account goes on. The demo and the wallet pages never share a page load.
- **Auditor access file.** AES-GCM with a key from the password (PBKDF2-SHA256, 600,000 rounds). It holds the network, factory, vault, token, company name, auditor id, the company auditor key, and the vault's `item_settled` and `transfer` events that this browser saved. The auditor's page checks that our factory created the vault and that the key matches the point registered for its auditor id. For every payment the contract lists, it looks for a record with the same month, agreement, worker and `c_transfer`. An amount counts as checked when Stellar RPC still has the same events, or when every payment of the month is there and they add up to the public total; otherwise the row says "Can't be checked".
- **Wallets.** "Connect wallet" opens the Stellar Wallets Kit's own picker. The Kit keeps which wallet and address were connected, so after a reload the header shows the wallet at once; a wallet that can be asked without a popup is checked again, the others at their first signature. The page knows this from the Kit's module interface alone: a module with `onChange` tells its changes, and one whose `getAddress` takes `skipRequestAccess` is asked every 3 seconds and on focus. Two empty addresses while the wallet still answers mean that it is locked or on an account that has not approved this site; it does not say which. The keys from the key message stay in memory; a step that needs them shows "Unlock my payroll" or "Unlock my pay". A wallet employer's salaries and the vault's state are kept encrypted with a key from the signature.
- **Kept state and backups.** After every read, the page keeps each balance's and the vault's opening with the last ledger read, so it reads only newer events next time and still opens the money after RPC drops old ones. "Download backup" saves the same state to a file (encrypted for wallets; plain text, after a warning, for temporary accounts). A backup is loaded only when its network, account, label and every field are what the page expects; otherwise nothing is changed.
- **Errors.** One error at a time, in the footer of the panel where the action happened. It says what happened, whether anything was sent, and one next step; technical text is behind Details. A failed read is never an answer: only the contract's own "not found" is. When a signed transaction's result is unknown, the page asks the chain before it shows anything; when the chain doesn't answer either, it says that the result is unknown and offers only to check again, never to send again.
- **A signed payday.** From the signature until payday is set, a wallet employer's prepared payments are kept in local storage, per vault and month, so a closed tab can finish them. They are the transfer data and `delta` that the upload publishes anyway: no salary, key or `r_a`. A browser without them offers to discard the plan and prepare a new one, or, after payday, to pay the ordinary way. An armed plan can't be discarded.
- **Offer again.** A declined worker's row can take a new offer until the month is opened: the row forgets the declined agreement, and the next offer is a new agreement with its own `r_a`.
- **Never twice.** One run per flow in a tab, whatever remounts. A withdrawal or private send records its hash, deadline and the public commitments before and after it; after a reload the chain says whether it went through before it can run again. If RPC no longer keeps a transaction that old, the commitment on chain decides; if it can't, the page says it can't tell.
- **No jumps.** Buttons keep their size while busy; long actions show their step in the footer; first loads use skeletons of the final size.

Proofs run in a Web Worker; bb.js is served intact from `/bb`. Secrets never go into a URL or a log.

## Package versions

Every package is on its latest stable version, and CI runs on the latest LTS of Node (26), with one job on Node 22.12, the oldest the README allows. Kept back on purpose:

- **soroban-sdk 28:** OpenZeppelin's contracts 0.8.0 accept only `^28`.
- **Rust 1.100.1 and Stellar CLI 30.0.1:** they reproduce the deployed wasm byte for byte.
- **stellar-confidential-token-sdk:** pinned to a commit of its GitHub repository, the newest one. The npm package of the same name comes from another repository.

## Deployment

`scripts/deploy.ts` deploys from the committed wasm, in this order: test dollar (test dollar profile only), verifier, the six verification keys from OpenZeppelin v0.8.0 (sha256-checked), the deployer's verifier `manager` role revoked and admin renounced, auditor registry, default worker auditor (id 0), token, vault code, factory, the plan-check comparison, auditor `manager` granted to the factory, the deployer's auditor `manager` role revoked and admin renounced. It reads the roles back and writes `deployments/<profile>.json`. The default auditor's secret is written to `.secrets/` (git-ignored) and never printed.

`pnpm run redeploy:testnet` redeploys after a testnet reset, runs the official demo (`scripts/official-run.ts`) and prepares the underpay target (`scripts/cheat-run.ts`). The underpay target has one paid worker and one pending item, so it stays `Funded`; its saved underpayment's footprint comes from the paid item's settle with two keys swapped, so no exact payment for the pending item is ever built, and the vault key is discarded.
