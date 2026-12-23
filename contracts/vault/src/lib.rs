//! `PayrollVault`: one company's payroll contract.
//!
//! The vault is itself a confidential token account. It holds the escrow and
//! makes each payment itself, so `settle` checks the payment against the
//! signed agreement and moves the money in the same transaction.
//!
//! Funds leave the vault only through `settle` and `reclaim_item`. There is no
//! withdraw, spender, admin or upgrade path.
//!
//! Exported items use `//` comments, not `///`: doc comments are copied into
//! the wasm's interface spec, and on-chain code pays rent by size.
#![no_std]

mod curve;
mod events;
mod period;
mod types;

pub use curve::Q;
pub use types::*;

use events::*;
use soroban_sdk::{
    auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation},
    contract, contractclient, contractimpl, token, vec,
    xdr::FromXdr,
    Address, Bytes, BytesN, Env, IntoVal, String, Symbol, Vec,
};
use stellar_confidential::{ConfidentialAccount, TransferData};

// The subset of OpenZeppelin's `ConfidentialToken` the vault calls.
#[contractclient(name = "TokenClient")]
pub trait ConfidentialTokenApi {
    fn register(e: Env, account: Address, auditor_id: u32, data: Bytes);
    fn deposit(e: Env, from: Address, to: Address, amount: i128);
    fn merge(e: Env, account: Address);
    fn confidential_transfer(e: Env, from: Address, to: Address, data: Bytes);
    fn confidential_balance(e: Env, account: Address) -> ConfidentialAccount;
}

#[contract]
pub struct PayrollVault;

// Storage lifetime: on write, entries with fewer than 29 days left are
// extended to 30 days (as in OpenZeppelin's token). Expired entries are
// archived, not deleted, and can be restored.
const DAY_IN_LEDGERS: u32 = 17_280;
const EXTEND_TO: u32 = 30 * DAY_IN_LEDGERS;
const THRESHOLD: u32 = EXTEND_TO - DAY_IN_LEDGERS;

fn bump_instance(e: &Env) {
    e.storage().instance().extend_ttl(THRESHOLD, EXTEND_TO);
}

fn put<V: IntoVal<Env, soroban_sdk::Val>>(e: &Env, key: &DataKey, v: &V) {
    e.storage().persistent().set(key, v);
    e.storage()
        .persistent()
        .extend_ttl(key, THRESHOLD, EXTEND_TO);
}

fn company(e: &Env) -> Company {
    e.storage().instance().get(&DataKey::Company).unwrap()
}

fn last_opened(e: &Env) -> u32 {
    e.storage()
        .instance()
        .get(&DataKey::LastOpened)
        .unwrap_or(0)
}

fn live(e: &Env) -> Vec<u32> {
    e.storage()
        .instance()
        .get(&DataKey::Live)
        .unwrap_or_else(|| Vec::new(e))
}

fn set_live(e: &Env, ids: &Vec<u32>) {
    e.storage().instance().set(&DataKey::Live, ids);
}

fn remove_live(e: &Env, id: u32) {
    let mut ids = live(e);
    if let Some(i) = ids.first_index_of(id) {
        ids.remove(i);
    }
    set_live(e, &ids);
}

fn load_agreement(e: &Env, id: u32) -> Result<Agreement, Error> {
    e.storage()
        .persistent()
        .get(&DataKey::Agreement(id))
        .ok_or(Error::AgreementNotFound)
}

fn load_run(e: &Env, period: u32) -> Result<Run, Error> {
    e.storage()
        .persistent()
        .get(&DataKey::Run(period))
        .ok_or(Error::RunNotFound)
}

fn load_item(e: &Env, period: u32, id: u32) -> Result<Item, Error> {
    e.storage()
        .persistent()
        .get(&DataKey::Item(period, id))
        .ok_or(Error::ItemNotFound)
}

fn status_event(e: &Env, a: &Agreement) {
    AgreementStatusChanged {
        agreement_id: a.id,
        worker: a.worker.clone(),
        status: a.status,
        last_period: a.last_period,
    }
    .publish(e);
}

// Returns the transfer's `C_transfer`, rejecting points that are neither
// on the curve nor the identity (the curve library would trap instead).
fn transfer_commitment(e: &Env, data: &Bytes) -> Result<BytesN<64>, Error> {
    let decoded = TransferData::from_xdr(e, data).map_err(|_| Error::MalformedTransferData)?;
    let c = decoded.payload.c_transfer;
    if !curve::is_valid_point(e, &c) {
        return Err(Error::MalformedTransferData);
    }
    Ok(c)
}

// The match check `C_transfer == C_agreed + delta·H`, with `delta < q`.
fn check_payment(
    e: &Env,
    item: &Item,
    data: &Bytes,
    delta: &BytesN<32>,
) -> Result<BytesN<64>, Error> {
    let d = curve::Scalar::mod_q(delta).ok_or(Error::InvalidScalar)?;
    let c_transfer = transfer_commitment(e, data)?;
    if !curve::payment_matches(e, &item.c_agreed, &c_transfer, &d) {
        return Err(Error::PaymentDoesNotMatchAgreement);
    }
    Ok(c_transfer)
}

fn earliest_active_start(e: &Env) -> Result<Option<u32>, Error> {
    let mut first: Option<u32> = None;
    for id in live(e).iter() {
        let a = load_agreement(e, id)?;
        if a.status == AgreementStatus::Active {
            first = Some(first.map_or(a.start_period, |f| f.min(a.start_period)));
        }
    }
    Ok(first)
}

// A run closes when no item is pending or released: `Settled` if every item
// was paid, `ClosedIncomplete` if any was reclaimed.
fn close_if_done(e: &Env, run: &mut Run) {
    let resolved = run.settled.checked_add(run.reclaimed).unwrap();
    if resolved == run.roster_len {
        run.status = if run.reclaimed == 0 {
            RunStatus::Settled
        } else {
            RunStatus::ClosedIncomplete
        };
        run.closed_at = e.ledger().timestamp();
        RunClosed {
            period: run.period,
            status: run.status,
            settled: run.settled,
            reclaimed: run.reclaimed,
        }
        .publish(e);
    }
}

#[contractimpl]
impl PayrollVault {
    // Called once by the factory when it deploys the vault.
    pub fn __constructor(
        e: Env,
        employer: Address,
        name: String,
        token: Address,
        usdc: Address,
        auditor_id: u32,
        reclaim_delay_secs: u64,
    ) {
        let c = Company {
            employer,
            name,
            token,
            usdc,
            auditor_id,
            reclaim_delay_secs,
            account_open: false,
        };
        e.storage().instance().set(&DataKey::Company, &c);
        e.storage().instance().set(&DataKey::NextAgreementId, &1u32);
        e.storage().instance().set(&DataKey::LastOpened, &0u32);
        set_live(&e, &Vec::new(&e));
        bump_instance(&e);
    }

    // Registers the vault's own confidential account on the token. The factory
    // calls it in the deployment transaction, so no one can call it first.
    // Errors: `AlreadyOpen` on a second call.
    pub fn open_account(e: Env, register_data: Bytes) -> Result<(), Error> {
        let mut c = company(&e);
        if c.account_open {
            return Err(Error::AlreadyOpen);
        }
        c.account_open = true;
        e.storage().instance().set(&DataKey::Company, &c);
        bump_instance(&e);
        TokenClient::new(&e, &c.token).register(
            &e.current_contract_address(),
            &c.auditor_id,
            &register_data,
        );
        Ok(())
    }

    // Offers a hidden salary `c_agreed` to a registered worker, starting at
    // `start_period`. Employer only.
    // Errors: `NotWorker` (the employer or the vault), `InvalidCommitment`,
    // `InvalidPeriod`, `PeriodOutOfOrder` (start not after the last opened
    // period), `TooManyAgreements`, `WorkerNotRegistered`.
    pub fn offer_agreement(
        e: Env,
        worker: Address,
        c_agreed: BytesN<64>,
        sealed: SealedTerms,
        start_period: u32,
    ) -> Result<u32, Error> {
        let c = company(&e);
        c.employer.require_auth();
        if worker == c.employer || worker == e.current_contract_address() {
            return Err(Error::NotWorker);
        }
        if !curve::is_valid_commitment(&e, &c_agreed) {
            return Err(Error::InvalidCommitment);
        }
        if !period::is_valid(start_period) {
            return Err(Error::InvalidPeriod);
        }
        if start_period <= last_opened(&e) {
            return Err(Error::PeriodOutOfOrder);
        }
        let mut ids = live(&e);
        if ids.len() >= MAX_ACTIVE {
            return Err(Error::TooManyAgreements);
        }
        match TokenClient::new(&e, &c.token).try_confidential_balance(&worker) {
            Ok(Ok(_)) => {}
            _ => return Err(Error::WorkerNotRegistered),
        }

        let id: u32 = e
            .storage()
            .instance()
            .get(&DataKey::NextAgreementId)
            .unwrap();
        e.storage()
            .instance()
            .set(&DataKey::NextAgreementId, &id.checked_add(1).unwrap());
        let a = Agreement {
            id,
            worker: worker.clone(),
            c_agreed: c_agreed.clone(),
            status: AgreementStatus::Offered,
            start_period,
            last_period: 0,
            accepted_at: 0,
        };
        put(&e, &DataKey::Agreement(id), &a);
        put(&e, &DataKey::Sealed(id), &sealed);
        ids.push_back(id);
        set_live(&e, &ids);
        bump_instance(&e);
        AgreementOffered {
            agreement_id: id,
            worker,
            c_agreed,
            sealed,
            start_period,
        }
        .publish(&e);
        Ok(id)
    }

    // Withdraws an offer the worker has not answered. Employer only.
    // Errors: `AgreementNotFound`, `InvalidAgreementStatus`.
    pub fn withdraw_offer(e: Env, agreement_id: u32) -> Result<(), Error> {
        company(&e).employer.require_auth();
        let mut a = load_agreement(&e, agreement_id)?;
        if a.status != AgreementStatus::Offered {
            return Err(Error::InvalidAgreementStatus);
        }
        a.status = AgreementStatus::Withdrawn;
        put(&e, &DataKey::Agreement(agreement_id), &a);
        remove_live(&e, agreement_id);
        status_event(&e, &a);
        Ok(())
    }

    // Accepts an offer. Worker only. `c_agreed` repeats the commitment so the
    // worker's signature covers it exactly.
    // Errors: `AgreementNotFound`, `InvalidAgreementStatus`, `CommitmentMismatch`,
    // `PeriodOutOfOrder` (its start period has already been opened).
    pub fn accept_agreement(e: Env, agreement_id: u32, c_agreed: BytesN<64>) -> Result<(), Error> {
        let mut a = load_agreement(&e, agreement_id)?;
        a.worker.require_auth();
        if a.status != AgreementStatus::Offered {
            return Err(Error::InvalidAgreementStatus);
        }
        if c_agreed != a.c_agreed {
            return Err(Error::CommitmentMismatch);
        }
        if a.start_period <= last_opened(&e) {
            return Err(Error::PeriodOutOfOrder);
        }
        a.status = AgreementStatus::Active;
        a.accepted_at = e.ledger().timestamp();
        put(&e, &DataKey::Agreement(agreement_id), &a);
        status_event(&e, &a);
        Ok(())
    }

    // Declines an offer. Worker only.
    // Errors: `AgreementNotFound`, `InvalidAgreementStatus`.
    pub fn decline_agreement(e: Env, agreement_id: u32) -> Result<(), Error> {
        let mut a = load_agreement(&e, agreement_id)?;
        a.worker.require_auth();
        if a.status != AgreementStatus::Offered {
            return Err(Error::InvalidAgreementStatus);
        }
        a.status = AgreementStatus::Declined;
        put(&e, &DataKey::Agreement(agreement_id), &a);
        remove_live(&e, agreement_id);
        status_event(&e, &a);
        Ok(())
    }

    // Sets the last paid period of an active agreement. Either party may call it.
    // A worker may pick any period from the last opened one; an employer only from
    // the next unopened one, so a worker cannot be dropped just before a run opens.
    // A date can only move earlier, so neither party can extend the other's obligation.
    // Errors: `NotEmployer` (caller is neither party), `AgreementNotFound`,
    // `InvalidAgreementStatus`, `InvalidPeriod`, `EndTooEarly`.
    pub fn end_agreement(
        e: Env,
        caller: Address,
        agreement_id: u32,
        last_period: u32,
    ) -> Result<(), Error> {
        caller.require_auth();
        let c = company(&e);
        let mut a = load_agreement(&e, agreement_id)?;
        if a.status != AgreementStatus::Active {
            return Err(Error::InvalidAgreementStatus);
        }
        if !period::is_valid(last_period) || (a.last_period != 0 && last_period > a.last_period) {
            return Err(Error::InvalidPeriod);
        }
        let lo = last_opened(&e);
        let min = if caller == a.worker {
            lo
        } else if caller == c.employer {
            let next_unopened = if lo == 0 {
                a.start_period
            } else {
                period::next(lo)
            };
            a.start_period.max(next_unopened)
        } else {
            return Err(Error::NotEmployer);
        };
        if last_period < min {
            return Err(Error::EndTooEarly);
        }
        a.last_period = last_period;
        if last_period < a.start_period {
            a.status = AgreementStatus::Ended;
            remove_live(&e, agreement_id);
        }
        put(&e, &DataKey::Agreement(agreement_id), &a);
        status_event(&e, &a);
        Ok(())
    }

    // Opens the run for `period`. Employer only. The contract builds the roster
    // from every active agreement covering the period; the employer passes no list.
    // The first run must use the earliest active start period, and every later run
    // the next calendar month, so no month is skipped.
    // Errors: `InvalidPeriod`, `PeriodOutOfOrder`, `AlreadyOpen`, `PayByInPast`.
    pub fn open_run(e: Env, period: u32, pay_by: u64) -> Result<(), Error> {
        company(&e).employer.require_auth();
        if !period::is_valid(period) {
            return Err(Error::InvalidPeriod);
        }
        let lo = last_opened(&e);
        if lo != 0 {
            if period != period::next(lo) {
                return Err(Error::PeriodOutOfOrder);
            }
        } else if let Some(first) = earliest_active_start(&e)? {
            if period != first {
                return Err(Error::PeriodOutOfOrder);
            }
        }
        let mut reopened = 0u32;
        if let Ok(existing) = load_run(&e, period) {
            if existing.status != RunStatus::Cancelled {
                return Err(Error::AlreadyOpen);
            }
            reopened = existing.reopened.checked_add(1).unwrap();
        }
        let now = e.ledger().timestamp();
        if pay_by <= now {
            return Err(Error::PayByInPast);
        }

        let mut roster: Vec<u32> = Vec::new(&e);
        let mut kept: Vec<u32> = Vec::new(&e);
        let mut c_sum = curve::identity(&e);
        for id in live(&e).iter() {
            let mut a = load_agreement(&e, id)?;
            if a.status == AgreementStatus::Active && a.last_period != 0 && a.last_period < period {
                a.status = AgreementStatus::Ended;
                put(&e, &DataKey::Agreement(id), &a);
                status_event(&e, &a);
                continue;
            }
            kept.push_back(id);
            if a.status == AgreementStatus::Active && a.start_period <= period {
                c_sum = curve::add(&e, &c_sum, &a.c_agreed);
                roster.push_back(id);
                let item = Item {
                    agreement_id: id,
                    worker: a.worker,
                    c_agreed: a.c_agreed,
                    status: ItemStatus::Pending,
                    c_transfer: None,
                    delta: None,
                    settled_at: 0,
                };
                put(&e, &DataKey::Item(period, id), &item);
            }
        }
        set_live(&e, &kept);
        e.storage().instance().set(&DataKey::LastOpened, &period);
        bump_instance(&e);

        let mut run = Run {
            period,
            status: RunStatus::Open,
            pay_by,
            roster_len: roster.len(),
            settled: 0,
            reclaimed: 0,
            c_sum: c_sum.clone(),
            total: 0,
            r_sum: BytesN::from_array(&e, &[0u8; 32]),
            reopened,
            opened_at: now,
            funded_at: 0,
            closed_at: 0,
        };
        put(&e, &DataKey::Roster(period), &roster);
        RunOpened {
            period,
            pay_by,
            roster_len: run.roster_len,
            c_sum,
        }
        .publish(&e);
        if run.roster_len == 0 {
            close_if_done(&e, &mut run);
        }
        put(&e, &DataKey::Run(period), &run);
        Ok(())
    }

    // Cancels the latest run while it is unfunded and `pay_by` has not passed.
    // Employer only. Deletes its items; the period must be opened again.
    // Errors: `RunNotFound`, `InvalidRunStatus`, `PeriodOutOfOrder` (not the latest run).
    pub fn cancel_run(e: Env, period: u32) -> Result<(), Error> {
        company(&e).employer.require_auth();
        let mut run = load_run(&e, period)?;
        if run.status != RunStatus::Open {
            return Err(Error::InvalidRunStatus);
        }
        if period != last_opened(&e) {
            return Err(Error::PeriodOutOfOrder);
        }
        if e.ledger().timestamp() > run.pay_by {
            return Err(Error::InvalidRunStatus);
        }
        let roster: Vec<u32> = e
            .storage()
            .persistent()
            .get(&DataKey::Roster(period))
            .unwrap();
        for id in roster.iter() {
            e.storage().persistent().remove(&DataKey::Item(period, id));
        }
        e.storage().persistent().remove(&DataKey::Roster(period));
        run.status = RunStatus::Cancelled;
        run.closed_at = e.ledger().timestamp();
        put(&e, &DataKey::Run(period), &run);

        let before = period::prev(period);
        let restore = match load_run(&e, before) {
            Ok(r) if r.status != RunStatus::Cancelled => before,
            _ => 0,
        };
        e.storage().instance().set(&DataKey::LastOpened, &restore);
        bump_instance(&e);
        RunClosed {
            period,
            status: run.status,
            settled: 0,
            reclaimed: 0,
        }
        .publish(&e);
        Ok(())
    }

    // Funds a run with exactly the roster total. Employer only. Checks
    // `c_sum == total·G + r_sum·H`, then pulls `total`, deposits it into the vault's
    // confidential account and merges.
    // Errors: `RunNotFound`, `InvalidRunStatus`, `FundingMismatch`, `InvalidScalar` (`r_sum >= q`).
    pub fn fund_run(e: Env, period: u32, total: i128, r_sum: BytesN<32>) -> Result<(), Error> {
        let c = company(&e);
        c.employer.require_auth();
        let mut run = load_run(&e, period)?;
        if run.status != RunStatus::Open {
            return Err(Error::InvalidRunStatus);
        }
        if total <= 0 {
            return Err(Error::FundingMismatch);
        }
        let r = curve::Scalar::mod_q(&r_sum).ok_or(Error::InvalidScalar)?;
        if curve::commit(&e, total as u128, &r) != run.c_sum {
            return Err(Error::FundingMismatch);
        }
        run.status = RunStatus::Funded;
        run.total = total;
        run.r_sum = r_sum.clone();
        run.funded_at = e.ledger().timestamp();
        put(&e, &DataKey::Run(period), &run);
        RunFunded {
            period,
            total,
            r_sum,
        }
        .publish(&e);

        let me = e.current_contract_address();
        token::Client::new(&e, &c.usdc).transfer(&c.employer, &me, &total);
        // The token's deposit pulls `total` from the vault; authorize that call.
        e.authorize_as_current_contract(vec![
            &e,
            InvokerContractAuthEntry::Contract(SubContractInvocation {
                context: ContractContext {
                    contract: c.usdc.clone(),
                    fn_name: Symbol::new(&e, "transfer"),
                    args: (me.clone(), c.token.clone(), total).into_val(&e),
                },
                sub_invocations: vec![&e],
            }),
        ]);
        let t = TokenClient::new(&e, &c.token);
        t.deposit(&me, &me, &total);
        t.merge(&me);
        Ok(())
    }

    // Pays one roster item through the match check. Anyone may submit it: only the
    // holder of the vault's spending key can make a valid transfer proof, and the
    // recipient comes from storage.
    // Errors: `RunNotFound`, `InvalidRunStatus`, `ItemNotFound`, `ItemNotPending`,
    // `InvalidScalar` (`delta >= q`), `MalformedTransferData`, `PaymentDoesNotMatchAgreement`.
    pub fn settle(
        e: Env,
        period: u32,
        agreement_id: u32,
        transfer_data: Bytes,
        delta: BytesN<32>,
    ) -> Result<(), Error> {
        let c = company(&e);
        let mut run = load_run(&e, period)?;
        if run.status != RunStatus::Funded {
            return Err(Error::InvalidRunStatus);
        }
        let mut item = load_item(&e, period, agreement_id)?;
        if item.status != ItemStatus::Pending {
            return Err(Error::ItemNotPending);
        }
        let c_transfer = check_payment(&e, &item, &transfer_data, &delta)?;

        item.status = ItemStatus::Settled;
        item.c_transfer = Some(c_transfer.clone());
        item.delta = Some(delta.clone());
        item.settled_at = e.ledger().timestamp();
        put(&e, &DataKey::Item(period, agreement_id), &item);
        run.settled = run.settled.checked_add(1).unwrap();
        ItemSettled {
            period,
            agreement_id,
            worker: item.worker.clone(),
            c_transfer,
            delta,
        }
        .publish(&e);
        close_if_done(&e, &mut run);
        put(&e, &DataKey::Run(period), &run);

        TokenClient::new(&e, &c.token).confidential_transfer(
            &e.current_contract_address(),
            &item.worker,
            &transfer_data,
        );
        Ok(())
    }

    // Gives up an unpaid item, so the employer may reclaim it at once. Worker only.
    // Errors: `RunNotFound`, `InvalidRunStatus`, `ItemNotFound`, `ItemNotPending`.
    pub fn release_item(e: Env, period: u32, agreement_id: u32) -> Result<(), Error> {
        let run = load_run(&e, period)?;
        if run.status != RunStatus::Funded {
            return Err(Error::InvalidRunStatus);
        }
        let mut item = load_item(&e, period, agreement_id)?;
        item.worker.require_auth();
        if item.status != ItemStatus::Pending {
            return Err(Error::ItemNotPending);
        }
        item.status = ItemStatus::Released;
        put(&e, &DataKey::Item(period, agreement_id), &item);
        ItemReleased {
            period,
            agreement_id,
            worker: item.worker,
        }
        .publish(&e);
        Ok(())
    }

    // Returns an item's escrow to the employer's own confidential account through
    // the same match check. Employer only. Allowed after `release_item`, or once
    // `pay_by + reclaim_delay_secs` has passed.
    // Errors: as `settle`, plus `ReclaimNotAllowed`.
    pub fn reclaim_item(
        e: Env,
        period: u32,
        agreement_id: u32,
        transfer_data: Bytes,
        delta: BytesN<32>,
    ) -> Result<(), Error> {
        let c = company(&e);
        c.employer.require_auth();
        let mut run = load_run(&e, period)?;
        if run.status != RunStatus::Funded {
            return Err(Error::InvalidRunStatus);
        }
        let mut item = load_item(&e, period, agreement_id)?;
        match item.status {
            ItemStatus::Released => {}
            ItemStatus::Pending => {
                let after = run.pay_by.saturating_add(c.reclaim_delay_secs);
                if e.ledger().timestamp() <= after {
                    return Err(Error::ReclaimNotAllowed);
                }
            }
            _ => return Err(Error::ItemNotPending),
        }
        let c_transfer = check_payment(&e, &item, &transfer_data, &delta)?;

        item.status = ItemStatus::Reclaimed;
        item.c_transfer = Some(c_transfer.clone());
        item.delta = Some(delta.clone());
        item.settled_at = e.ledger().timestamp();
        put(&e, &DataKey::Item(period, agreement_id), &item);
        run.reclaimed = run.reclaimed.checked_add(1).unwrap();
        ItemReclaimed {
            period,
            agreement_id,
            c_transfer,
            delta,
        }
        .publish(&e);
        close_if_done(&e, &mut run);
        put(&e, &DataKey::Run(period), &run);

        TokenClient::new(&e, &c.token).confidential_transfer(
            &e.current_contract_address(),
            &c.employer,
            &transfer_data,
        );
        Ok(())
    }

    // The company's configuration.
    pub fn get_company(e: Env) -> Company {
        company(&e)
    }

    // One agreement. Errors: `AgreementNotFound`.
    pub fn get_agreement(e: Env, agreement_id: u32) -> Result<Agreement, Error> {
        load_agreement(&e, agreement_id)
    }

    // The sealed terms of an agreement, kept in storage because RPC drops events.
    // Errors: `AgreementNotFound`.
    pub fn get_sealed_terms(e: Env, agreement_id: u32) -> Result<SealedTerms, Error> {
        e.storage()
            .persistent()
            .get(&DataKey::Sealed(agreement_id))
            .ok_or(Error::AgreementNotFound)
    }

    // Ids of agreements that are `Offered` or `Active`.
    pub fn live_agreements(e: Env) -> Vec<u32> {
        live(&e)
    }

    // One run. Errors: `RunNotFound`.
    pub fn get_run(e: Env, period: u32) -> Result<Run, Error> {
        load_run(&e, period)
    }

    // The roster items of a run, in roster order. Errors: `RunNotFound`.
    pub fn get_items(e: Env, period: u32) -> Result<Vec<Item>, Error> {
        load_run(&e, period)?;
        let roster: Vec<u32> = e
            .storage()
            .persistent()
            .get(&DataKey::Roster(period))
            .unwrap_or_else(|| Vec::new(&e));
        let mut out = Vec::new(&e);
        for id in roster.iter() {
            out.push_back(load_item(&e, period, id)?);
        }
        Ok(out)
    }

    // The period the next `open_run` must use, or 0 before the first run.
    pub fn next_period(e: Env) -> u32 {
        match last_opened(&e) {
            0 => 0,
            p => period::next(p),
        }
    }
}

#[cfg(test)]
mod test;
