# Contracts in 0.2

What 0.2 adds to the vault and the factory. Existing functions, their signatures and error numbers 1 to 22 are unchanged. The factory's constructor takes one more argument, `verifier`.

## Vault functions

| Function | Who may call | What it does |
|---|---|---|
| `init_checks(verifier, auditors, addr_f)` | anyone, once (the factory, in the creation transaction) | Sets what the vault needs to check plans |
| `offer_agreements(offers)` | employer | Up to 25 offers in one transaction, each checked as `offer_agreement` |
| `request_join(worker, invite_id)` | the worker | Asks to join through an invite. Grants nothing. At most 5 accounts per invite, kept 7 days |
| `get_joins(invite_id)` | anyone | Accounts that asked to join through an invite |
| `commit_funding(period, total, r_sum)` | employer | Commits the exact total and blinding sum for an Open run, checked against `c_sum` |
| `get_commitment(period)` | anyone | The run's commitment |
| `fund_from_balance(period)` | anyone | Funds a committed run from the vault's plain token balance |
| `get_surplus()` | anyone | Plain balance beyond committed totals |
| `sweep_surplus(amount)` | employer | Sends surplus to the employer. Never the confidential escrow |
| `sign_plan(period, ids, hashes)` | employer | Starts a plan for a Funded run: every item once, in order, with `sha256(transfer_data ‖ delta)` per payment |
| `upload_plan(uploads)` | anyone | Stores payments that match the signed hashes |
| `check_plan(n)` | anyone | Checks the next `n` payments as the token will; arms the plan after the last |
| `pay_plan(n)` | anyone, on or after `pay_by` | Pays the next `n` payments of an armed plan |
| `discard_plan(caller)` | employer before arming; anyone after `pay_by` if not armed | Removes an unarmed plan |
| `get_plan()` | anyone | The plan |
| `get_checks()` | anyone | Verifier, auditor registry and `addr_f` |

## Factory functions

| Function | Who may call | What it does |
|---|---|---|
| `checks()` | anyone | Verifier and the token's `addr_f`, computed on chain at deployment |
| `register_auditor(account, point)` | the account | Registers the account's own auditor key under the next id. One per account; no one can replace it |
| `auditor_of(account)` | anyone | That id, if any |
| `join(worker, vault, invite_id, auditor_point, register_data)` | the worker, one approval | Own auditor key, token account and join request in one transaction |

## New errors

Vault: 23 `PlanActive`, 24 `NoPlan`, 25 `PlanArmed`, 26 `PlanNotArmed`, 27 `PlanNotComplete`, 28 `PlanHashMismatch`, 29 `PlanNotUploaded`, 30 `PlanBadProof`, 31 `BeforePayday`, 32 `PayByTooFar`, 33 `NoCommitment`, 34 `InsufficientBalance`, 35 `ChecksAlreadySet`, 36 `ChecksNotSet`, 37 `JoinFull`, 38 `InvalidOfferList`, 39 `InvalidAmount`.
Factory: 1 `AuditorAlreadyRegistered`, 2 `NotACompany`.

## Plan states

```mermaid
stateDiagram-v2
    [*] --> NoPlan
    NoPlan --> Signed: sign_plan (employer; run Funded, nothing paid, released or reclaimed; pay_by within 90 days)
    Signed --> Signed: upload_plan (anyone, matching hashes) / check_plan (anyone, in order)
    Signed --> NoPlan: discard_plan (employer, or anyone after pay_by)
    Signed --> Armed: check_plan passes the last payment (PlanArmed event)
    Armed --> Armed: pay_plan before the last payment (anyone, on or after pay_by)
    Armed --> NoPlan: pay_plan pays the last payment (PlanPaid event)
```

While a plan exists, Signed or Armed, these are refused for every run with `PlanActive`:
- `sign_plan`, `fund_run`, `fund_from_balance`, `settle` and `reclaim_item`;
- `release_item` for items of the planned run.

The vault's spendable balance changes only through these functions, and a stranger's `merge` of the vault's account fails because the vault must authorize it. Deposits from anyone stay allowed: they reach the vault's receiving balance, which no prepared payment uses.

An armed plan can only be paid. Nobody can change it, discard it or reorder it, including the employer.

## Storage lifetime

`sign_plan` and `upload_plan` keep everything paying the plan reads alive until `pay_by` plus 7 days, counted at 4 seconds per ledger: the plan, its payments, the run, the roster, the items and the vault instance. It is capped at the network's maximum lifetime. `pay_by` may be at most 90 days ahead.

Archived entries can be restored by anyone, and Protocol 23 restores them automatically inside the transaction that reads them. This includes the token's account entries, which the vault cannot extend. The contract test `plan_pays_after_storage_expires_and_is_restored` pays after them, emulated by the local host. On testnet the minimum lifetime is 7 days, so archiving was not observed.

Payment data is not deleted after paying: deleting costs a write and Soroban refunds no rent.

## Funding commitments

`cancel_run` deletes the run's commitment and releases its reservation. A reopened run can have a different roster and `c_sum`, so it needs a new `commit_funding`. `fund_run` also deletes a commitment for its run: money that arrived for it becomes surplus.
