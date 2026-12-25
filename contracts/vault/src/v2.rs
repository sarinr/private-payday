//! Version 0.2 entry points: payday plans, funding from the vault's balance,
//! join requests and several offers at once. The vault-wide plan lock lives
//! in `lib.rs` (`no_plan`), because it guards the 0.1 functions too.
use crate::events::*;
use crate::*;
use soroban_sdk::{
    contractclient, contractimpl, token, xdr::FromXdr, Address, Bytes, BytesN, Env, Vec,
};
use stellar_confidential::verifier::{CircuitType, ConfidentialVerifierClient};
use stellar_confidential::TransferData;
use stellar_contract_utils::crypto::grumpkin::Grumpkin;

// The auditor registry call the plan check needs (OpenZeppelin example).
#[allow(dead_code)]
#[contractclient(name = "AuditorClient")]
pub trait AuditorApi {
    fn get_key(e: Env, auditor_id: u32) -> BytesN<64>;
}

// Ledgers per day at the fastest close time we allow for (4 s), so plan
// storage outlives `pay_by` even if ledgers close faster than 5 s.
const FAST_LEDGERS_PER_DAY: u64 = 21_600;
// Plan storage lives at least this long past `pay_by`.
const MARGIN_DAYS: u64 = 7;
const JOIN_TTL: u32 = 7 * 17_280;

fn checks(e: &Env) -> Result<Checks, Error> {
    e.storage()
        .instance()
        .get(&DataKey::Checks)
        .ok_or(Error::ChecksNotSet)
}

// Keeps what paying the plan reads alive until `pay_by` plus a margin,
// capped at the network's maximum entry lifetime.
fn keep_alive(e: &Env, key: &DataKey, pay_by: u64) {
    let now = e.ledger().timestamp();
    let ahead = pay_by.saturating_sub(now) / 86_400 + 1 + MARGIN_DAYS;
    let ledgers = (ahead * FAST_LEDGERS_PER_DAY).min(e.storage().max_ttl() as u64) as u32;
    if e.storage().persistent().has(key) {
        e.storage().persistent().extend_ttl(key, ledgers, ledgers);
    }
}

fn keep_instance(e: &Env, pay_by: u64) {
    let now = e.ledger().timestamp();
    let ahead = pay_by.saturating_sub(now) / 86_400 + 1 + MARGIN_DAYS;
    let ledgers = (ahead * FAST_LEDGERS_PER_DAY).min(e.storage().max_ttl() as u64) as u32;
    e.storage().instance().extend_ttl(ledgers, ledgers);
}

fn payment_hash(e: &Env, transfer_data: &Bytes, delta: &BytesN<32>) -> BytesN<32> {
    let mut b = transfer_data.clone();
    b.extend_from_array(&delta.to_array());
    e.crypto().sha256(&b).into()
}

// Public inputs of the token's transfer circuit, in OpenZeppelin's order
// (stellar-confidential 0.8.0 `storage::confidential_transfer`), with the same
// canonical-encoding rule. Returns None where the token would refuse.
#[allow(clippy::too_many_arguments)]
fn transfer_public_inputs(
    e: &Env,
    c_spend: &BytesN<64>,
    y: &BytesN<64>,
    pvk_b: &BytesN<64>,
    addr_f: &BytesN<32>,
    k_aud_r: &BytesN<64>,
    k_aud_s: &BytesN<64>,
    p: &stellar_confidential::TransferPayload,
) -> Option<Bytes> {
    let mut pi = Bytes::new(e);
    for pt in [c_spend, y, pvk_b] {
        if !Grumpkin::is_canonical_point(pt) {
            return None;
        }
        pi.append(&Bytes::from(pt));
    }
    if !Grumpkin::is_canonical_field(addr_f) {
        return None;
    }
    pi.append(&Bytes::from(addr_f));
    for pt in [
        k_aud_r,
        k_aud_s,
        &p.c_spend_new,
        &p.c_transfer,
        &p.r_e_point,
    ] {
        if !Grumpkin::is_canonical_point(pt) {
            return None;
        }
        pi.append(&Bytes::from(pt));
    }
    for f in [
        &p.v_tilde,
        &p.b_tilde,
        &p.sigma,
        &p.v_tilde_aud_r,
        &p.r_tilde_aud_r,
        &p.v_tilde_aud_s,
        &p.b_tilde_aud_s,
        &p.r_tilde_aud_s,
    ] {
        if !Grumpkin::is_canonical_field(f) {
            return None;
        }
        pi.append(&Bytes::from(f));
    }
    Some(pi)
}

#[contractimpl]
impl PayrollVault {
    /// Sets the contracts the vault uses to check payday plans. The factory calls it in the
    /// transaction that deploys the vault, so no one can call it first.
    ///
    /// # Arguments
    ///
    /// * `verifier` - The verifier the token uses.
    /// * `auditors` - The auditor registry the token uses.
    /// * `addr_f` - The token's address as a field element, computed by the factory.
    ///
    /// # Authorization
    ///
    /// Anyone may call. It succeeds only once.
    ///
    /// # Errors
    ///
    /// * `ChecksAlreadySet` - Already set.
    pub fn init_checks(
        e: Env,
        verifier: Address,
        auditors: Address,
        addr_f: BytesN<32>,
    ) -> Result<(), Error> {
        if e.storage().instance().has(&DataKey::Checks) {
            return Err(Error::ChecksAlreadySet);
        }
        e.storage().instance().set(
            &DataKey::Checks,
            &Checks {
                verifier,
                auditors,
                addr_f,
            },
        );
        bump_instance(&e);
        Ok(())
    }

    /// Offers several hidden salaries in one transaction and returns the new agreement ids,
    /// in order. Each offer gets the same checks as `offer_agreement`; if one fails, none is made.
    ///
    /// # Arguments
    ///
    /// * `offers` - One to 25 offers.
    ///
    /// # Authorization
    ///
    /// The employer.
    ///
    /// # Errors
    ///
    /// * `InvalidOfferList` - The list is empty or longer than 25.
    /// * Every error of `offer_agreement`.
    ///
    /// # Events
    ///
    /// `AgreementOffered` for each offer.
    pub fn offer_agreements(e: Env, offers: Vec<Offer>) -> Result<Vec<u32>, Error> {
        let c = company(&e);
        c.employer.require_auth();
        if offers.is_empty() || offers.len() > MAX_ACTIVE {
            return Err(Error::InvalidOfferList);
        }
        let mut ids = live(&e);
        let mut out = Vec::new(&e);
        for o in offers.iter() {
            out.push_back(offer_one(&e, &c, &mut ids, o)?);
        }
        set_live(&e, &ids);
        bump_instance(&e);
        Ok(out)
    }

    /// Asks to join the company through an invite. It gives no rights and adds nobody to
    /// payroll: the employer still decides whether to send an offer. At most 5 accounts are
    /// kept per invite id, for 7 days; asking twice changes nothing.
    ///
    /// # Arguments
    ///
    /// * `worker` - The account asking. It must have a confidential account on the token.
    /// * `invite_id` - The random id from the invite link.
    ///
    /// # Authorization
    ///
    /// `worker`.
    ///
    /// # Errors
    ///
    /// * `NotWorker` - `worker` is the employer or the vault.
    /// * `WorkerNotRegistered` - `worker` has no confidential account.
    /// * `JoinFull` - The invite already has 5 join requests.
    ///
    /// # Events
    ///
    /// `JoinRequested`, unless the account had already asked.
    pub fn request_join(e: Env, worker: Address, invite_id: BytesN<32>) -> Result<(), Error> {
        worker.require_auth();
        let c = company(&e);
        if worker == c.employer || worker == e.current_contract_address() {
            return Err(Error::NotWorker);
        }
        match TokenClient::new(&e, &c.token).try_confidential_balance(&worker) {
            Ok(Ok(_)) => {}
            _ => return Err(Error::WorkerNotRegistered),
        }
        let key = DataKey::Joins(invite_id.clone());
        let mut joins: Vec<Address> = e
            .storage()
            .temporary()
            .get(&key)
            .unwrap_or_else(|| Vec::new(&e));
        if joins.contains(&worker) {
            return Ok(());
        }
        if joins.len() >= MAX_JOINS {
            return Err(Error::JoinFull);
        }
        joins.push_back(worker.clone());
        e.storage().temporary().set(&key, &joins);
        e.storage().temporary().extend_ttl(&key, JOIN_TTL, JOIN_TTL);
        JoinRequested { invite_id, worker }.publish(&e);
        Ok(())
    }

    /// Returns the accounts that asked to join through `invite_id`, oldest first.
    ///
    /// # Arguments
    ///
    /// * `invite_id` - The random id from the invite link.
    ///
    /// # Authorization
    ///
    /// Anyone may call.
    pub fn get_joins(e: Env, invite_id: BytesN<32>) -> Vec<Address> {
        e.storage()
            .temporary()
            .get(&DataKey::Joins(invite_id))
            .unwrap_or_else(|| Vec::new(&e))
    }

    /// Commits the exact total and blinding sum that `fund_from_balance` will deposit for an
    /// Open run, checked against the roster's `c_sum` as in `fund_run`. A new commitment
    /// replaces the old one. Cancelling the run deletes it; a reopened run needs a new one,
    /// because its roster can differ.
    ///
    /// # Arguments
    ///
    /// * `period` - The month, `YYYYMM`.
    /// * `total` - The run's total, in base units of the underlying asset.
    /// * `r_sum` - The sum of the roster's blinding values modulo `q`, big-endian.
    ///
    /// # Authorization
    ///
    /// The employer.
    ///
    /// # Errors
    ///
    /// * `RunNotFound` - No run exists for `period`.
    /// * `InvalidRunStatus` - The run is not `Open`.
    /// * `InvalidScalar` - `r_sum` is not below `q`.
    /// * `FundingMismatch` - `total` is not positive, or does not open `c_sum` with `r_sum`.
    ///
    /// # Events
    ///
    /// `FundingCommitted`.
    pub fn commit_funding(
        e: Env,
        period: u32,
        total: i128,
        r_sum: BytesN<32>,
    ) -> Result<(), Error> {
        company(&e).employer.require_auth();
        let run = load_run(&e, period)?;
        if run.status != RunStatus::Open {
            return Err(Error::InvalidRunStatus);
        }
        check_funding(&e, &run, total, &r_sum)?;
        drop_commitment(&e, period);
        put(
            &e,
            &DataKey::Commitment(period),
            &Commitment { total, r_sum },
        );
        e.storage()
            .instance()
            .set(&DataKey::Reserved, &(reserved(&e) + total));
        bump_instance(&e);
        FundingCommitted { period, total }.publish(&e);
        Ok(())
    }

    /// Returns a run's funding commitment.
    ///
    /// # Arguments
    ///
    /// * `period` - The month, `YYYYMM`.
    ///
    /// # Authorization
    ///
    /// Anyone may call.
    ///
    /// # Errors
    ///
    /// * `NoCommitment` - The run has no commitment.
    pub fn get_commitment(e: Env, period: u32) -> Result<Commitment, Error> {
        e.storage()
            .persistent()
            .get(&DataKey::Commitment(period))
            .ok_or(Error::NoCommitment)
    }

    /// Funds a committed run from money already in the vault, for example a cross-chain
    /// transfer. Anyone may trigger it once the vault's plain token balance covers the total;
    /// until then it fails and nothing changes. Money beyond committed totals stays as surplus.
    ///
    /// # Arguments
    ///
    /// * `period` - The month, `YYYYMM`.
    ///
    /// # Authorization
    ///
    /// Anyone may call.
    ///
    /// # Errors
    ///
    /// * `PlanActive` - A payday plan exists.
    /// * `RunNotFound` - No run exists for `period`.
    /// * `InvalidRunStatus` - The run is not `Open`.
    /// * `NoCommitment` - The run has no commitment.
    /// * `InsufficientBalance` - The vault's plain token balance is below the total.
    ///
    /// # Events
    ///
    /// `RunFunded`, plus the token's deposit and merge events.
    pub fn fund_from_balance(e: Env, period: u32) -> Result<(), Error> {
        let c = company(&e);
        no_plan(&e)?;
        let run = load_run(&e, period)?;
        if run.status != RunStatus::Open {
            return Err(Error::InvalidRunStatus);
        }
        let cm = Self::get_commitment(e.clone(), period)?;
        let balance = token::Client::new(&e, &c.usdc).balance(&e.current_contract_address());
        if balance < cm.total {
            return Err(Error::InsufficientBalance);
        }
        drop_commitment(&e, period);
        bump_instance(&e);
        fund_from_vault(&e, &c, period, run, cm.total, cm.r_sum, false)
    }

    /// Returns the vault's plain token balance beyond committed totals. The confidential
    /// escrow is not part of it.
    ///
    /// # Authorization
    ///
    /// Anyone may call.
    pub fn get_surplus(e: Env) -> i128 {
        let c = company(&e);
        let balance = token::Client::new(&e, &c.usdc).balance(&e.current_contract_address());
        (balance - reserved(&e)).max(0)
    }

    /// Sends surplus plain tokens to the employer: money beyond committed totals, such as an
    /// overpayment or a stranger's transfer. It never touches the confidential escrow.
    ///
    /// # Arguments
    ///
    /// * `amount` - Base units of the underlying asset.
    ///
    /// # Authorization
    ///
    /// The employer.
    ///
    /// # Errors
    ///
    /// * `InvalidAmount` - `amount` is not positive.
    /// * `InsufficientBalance` - `amount` is more than the surplus.
    ///
    /// # Events
    ///
    /// `SurplusSwept`, plus the asset's transfer event.
    pub fn sweep_surplus(e: Env, amount: i128) -> Result<(), Error> {
        let c = company(&e);
        c.employer.require_auth();
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        if amount > Self::get_surplus(e.clone()) {
            return Err(Error::InsufficientBalance);
        }
        token::Client::new(&e, &c.usdc).transfer(
            &e.current_contract_address(),
            &c.employer,
            &amount,
        );
        bump_instance(&e);
        SurplusSwept {
            to: c.employer,
            amount,
        }
        .publish(&e);
        Ok(())
    }

    /// Starts a payday plan for a funded run: the employer signs the ordered agreement ids
    /// and `sha256(transfer_data || delta)` of every payment. Anyone can then upload the
    /// payments and check them. From now until the plan is paid or discarded, the vault's
    /// spendable balance cannot change: no funding, `settle` or `reclaim_item` for any run.
    ///
    /// # Arguments
    ///
    /// * `period` - The funded run.
    /// * `ids` - Every roster item's agreement id, exactly once, in payment order.
    /// * `hashes` - Each payment's hash, in the same order.
    ///
    /// # Authorization
    ///
    /// The employer.
    ///
    /// # Errors
    ///
    /// * `PlanActive` - A plan already exists.
    /// * `ChecksNotSet` - The vault cannot check plans (created by an older factory).
    /// * `RunNotFound` - No run exists for `period`.
    /// * `InvalidRunStatus` - The run is not `Funded`.
    /// * `PayByInPast` - The run's `pay_by` has passed.
    /// * `PayByTooFar` - The run's `pay_by` is more than 90 days ahead.
    /// * `PlanNotComplete` - The lists do not cover every roster item exactly once, or an
    ///   item is already paid, released or reclaimed.
    ///
    /// # Events
    ///
    /// `PlanSigned`.
    pub fn sign_plan(
        e: Env,
        period: u32,
        ids: Vec<u32>,
        hashes: Vec<BytesN<32>>,
    ) -> Result<(), Error> {
        let c = company(&e);
        c.employer.require_auth();
        no_plan(&e)?;
        checks(&e)?;
        let run = load_run(&e, period)?;
        if run.status != RunStatus::Funded {
            return Err(Error::InvalidRunStatus);
        }
        let now = e.ledger().timestamp();
        if run.pay_by <= now {
            return Err(Error::PayByInPast);
        }
        if run.pay_by - now > MAX_PLAN_AHEAD_SECS {
            return Err(Error::PayByTooFar);
        }
        let roster: Vec<u32> = e
            .storage()
            .persistent()
            .get(&DataKey::Roster(period))
            .unwrap_or_else(|| Vec::new(&e));
        if run.settled != 0
            || run.reclaimed != 0
            || roster.is_empty()
            || ids.len() != roster.len()
            || hashes.len() != roster.len()
        {
            return Err(Error::PlanNotComplete);
        }
        for (i, id) in ids.iter().enumerate() {
            if !roster.contains(id) || ids.first_index_of(id) != Some(i as u32) {
                return Err(Error::PlanNotComplete);
            }
            if load_item(&e, period, id)?.status != ItemStatus::Pending {
                return Err(Error::PlanNotComplete);
            }
        }
        let start = TokenClient::new(&e, &c.token)
            .confidential_balance(&e.current_contract_address())
            .spendable_commitment;
        let plan = Plan {
            period,
            ids: ids.clone(),
            hashes,
            uploaded: 0,
            checked: 0,
            paid: 0,
            start: start.clone(),
            next_spend: start,
            pay_by: run.pay_by,
            signed_at: now,
            armed_at: 0,
        };
        e.storage().persistent().set(&DataKey::Plan, &plan);
        keep_alive(&e, &DataKey::Plan, run.pay_by);
        keep_alive(&e, &DataKey::Run(period), run.pay_by);
        keep_alive(&e, &DataKey::Roster(period), run.pay_by);
        for id in ids.iter() {
            keep_alive(&e, &DataKey::Item(period, id), run.pay_by);
        }
        keep_instance(&e, run.pay_by);
        PlanSigned {
            period,
            count: ids.len(),
            pay_by: run.pay_by,
        }
        .publish(&e);
        Ok(())
    }

    /// Stores prepared payments of the plan. Each must match the hash the employer signed for
    /// its position. Uploading a stored position again changes nothing. Any order works.
    ///
    /// # Arguments
    ///
    /// * `uploads` - Payments with their positions.
    ///
    /// # Authorization
    ///
    /// Anyone may call.
    ///
    /// # Errors
    ///
    /// * `NoPlan` - No plan exists.
    /// * `PlanArmed` - The plan is armed: every payment is already stored.
    /// * `PlanHashMismatch` - A position is out of range, or a payment does not match its hash.
    ///
    /// # Events
    ///
    /// `PlanUploaded` for each newly stored payment.
    pub fn upload_plan(e: Env, uploads: Vec<PlanUpload>) -> Result<(), Error> {
        let mut plan = load_plan(&e)?;
        if plan.armed_at != 0 {
            return Err(Error::PlanArmed);
        }
        for u in uploads.iter() {
            let i = u.index;
            if i >= plan.hashes.len()
                || payment_hash(&e, &u.transfer_data, &u.delta) != plan.hashes.get(i).unwrap()
            {
                return Err(Error::PlanHashMismatch);
            }
            if plan.uploaded & (1 << i) != 0 {
                continue;
            }
            let key = DataKey::PlanPayment(i);
            e.storage().persistent().set(
                &key,
                &PlanPayment {
                    transfer_data: u.transfer_data,
                    delta: u.delta,
                },
            );
            keep_alive(&e, &key, plan.pay_by);
            plan.uploaded |= 1 << i;
            PlanUploaded {
                period: plan.period,
                index: i,
            }
            .publish(&e);
        }
        e.storage().persistent().set(&DataKey::Plan, &plan);
        Ok(())
    }

    /// Checks the next `n` payments in order, as the token will when they are paid: the real
    /// proof against the verifier, with public inputs built from chain state (the balance the
    /// previous payment leaves, the vault's spending key, the worker's viewing key, both
    /// auditor keys), plus the match with the signed salary. When the last one passes, the plan
    /// is armed: nobody can change or discard it any more.
    ///
    /// # Arguments
    ///
    /// * `n` - How many to check in this call (3 fit in one transaction).
    ///
    /// # Authorization
    ///
    /// Anyone may call.
    ///
    /// # Errors
    ///
    /// * `NoPlan` - No plan exists.
    /// * `PlanArmed` - Every payment has already passed.
    /// * `PlanNotUploaded` - The next payment is not uploaded.
    /// * `MalformedTransferData` - A payment does not decode.
    /// * `InvalidScalar` - A `delta` is not below `q`.
    /// * `PaymentDoesNotMatchAgreement` - A payment does not equal the signed salary.
    /// * `PlanBadProof` - A proof does not verify, or uses an encoding the token refuses.
    ///
    /// # Events
    ///
    /// `PlanArmed` when the last payment passes.
    pub fn check_plan(e: Env, n: u32) -> Result<u32, Error> {
        let mut plan = load_plan(&e)?;
        if plan.armed_at != 0 {
            return Err(Error::PlanArmed);
        }
        let ck = checks(&e)?;
        let c = company(&e);
        let token = TokenClient::new(&e, &c.token);
        let auditors = AuditorClient::new(&e, &ck.auditors);
        let verifier = ConfidentialVerifierClient::new(&e, &ck.verifier);
        let vault = token.confidential_balance(&e.current_contract_address());
        let k_aud_s = auditors.get_key(&vault.auditor_id);
        let count = plan.ids.len();
        let end = count.min(plan.checked.saturating_add(n));
        for i in plan.checked..end {
            if plan.uploaded & (1 << i) == 0 {
                return Err(Error::PlanNotUploaded);
            }
            let p: PlanPayment = e
                .storage()
                .persistent()
                .get(&DataKey::PlanPayment(i))
                .ok_or(Error::PlanNotUploaded)?;
            let item = load_item(&e, plan.period, plan.ids.get(i).unwrap())?;
            check_payment(&e, &item, &p.transfer_data, &p.delta)?;
            let data = TransferData::from_xdr(&e, &p.transfer_data)
                .map_err(|_| Error::MalformedTransferData)?;
            let worker = token.confidential_balance(&item.worker);
            let k_aud_r = auditors.get_key(&worker.auditor_id);
            let pi = transfer_public_inputs(
                &e,
                &plan.next_spend,
                &vault.spending_public_key,
                &worker.viewing_public_key,
                &ck.addr_f,
                &k_aud_r,
                &k_aud_s,
                &data.payload,
            )
            .ok_or(Error::PlanBadProof)?;
            if !verifier.verify_proof(&CircuitType::Transfer, &pi, &data.proof) {
                return Err(Error::PlanBadProof);
            }
            plan.next_spend = data.payload.c_spend_new;
            plan.checked = i + 1;
        }
        if plan.checked == count {
            plan.armed_at = e.ledger().timestamp();
            PlanArmed {
                period: plan.period,
                count,
                pay_by: plan.pay_by,
            }
            .publish(&e);
        }
        e.storage().persistent().set(&DataKey::Plan, &plan);
        Ok(plan.checked)
    }

    /// Pays the next `n` payments of an armed plan, in order, on or after `pay_by`. Recipients
    /// and amounts come from storage. After the last payment the plan is removed and the
    /// vault-wide lock is lifted.
    ///
    /// # Arguments
    ///
    /// * `n` - How many to pay in this call (3 fit in one transaction).
    ///
    /// # Authorization
    ///
    /// Anyone may call.
    ///
    /// # Errors
    ///
    /// * `NoPlan` - No plan exists.
    /// * `PlanNotArmed` - Not every payment has passed its check.
    /// * `BeforePayday` - `pay_by` has not been reached.
    ///
    /// # Events
    ///
    /// `ItemSettled` for each payment (as `settle`), `RunClosed` when the run is done,
    /// `PlanPaid` after the last payment.
    pub fn pay_plan(e: Env, n: u32) -> Result<u32, Error> {
        let mut plan = load_plan(&e)?;
        if plan.armed_at == 0 {
            return Err(Error::PlanNotArmed);
        }
        if e.ledger().timestamp() < plan.pay_by {
            return Err(Error::BeforePayday);
        }
        let c = company(&e);
        let mut run = load_run(&e, plan.period)?;
        let count = plan.ids.len();
        let end = count.min(plan.paid.saturating_add(n));
        for i in plan.paid..end {
            let p: PlanPayment = e
                .storage()
                .persistent()
                .get(&DataKey::PlanPayment(i))
                .ok_or(Error::PlanNotUploaded)?;
            pay_item(
                &e,
                &c,
                &mut run,
                plan.period,
                plan.ids.get(i).unwrap(),
                &p.transfer_data,
                &p.delta,
            )?;
            plan.paid = i + 1;
        }
        put(&e, &DataKey::Run(plan.period), &run);
        if plan.paid == count {
            e.storage().persistent().remove(&DataKey::Plan);
            PlanPaid {
                period: plan.period,
                count,
            }
            .publish(&e);
        } else {
            e.storage().persistent().set(&DataKey::Plan, &plan);
        }
        Ok(plan.paid)
    }

    /// Discards a plan that is not armed, so the employer can start again. After `pay_by`
    /// anyone may discard it, so a plan that was never finished cannot lock the vault.
    ///
    /// # Arguments
    ///
    /// * `caller` - The employer, or anyone once `pay_by` has passed.
    ///
    /// # Authorization
    ///
    /// `caller`.
    ///
    /// # Errors
    ///
    /// * `NoPlan` - No plan exists.
    /// * `PlanArmed` - The plan is armed.
    /// * `NotEmployer` - `caller` is not the employer and `pay_by` has not passed.
    ///
    /// # Events
    ///
    /// `PlanDiscarded`.
    pub fn discard_plan(e: Env, caller: Address) -> Result<(), Error> {
        caller.require_auth();
        let plan = load_plan(&e)?;
        if plan.armed_at != 0 {
            return Err(Error::PlanArmed);
        }
        if caller != company(&e).employer && e.ledger().timestamp() <= plan.pay_by {
            return Err(Error::NotEmployer);
        }
        e.storage().persistent().remove(&DataKey::Plan);
        let mark = DataKey::Discarded(plan.period);
        e.storage().persistent().set(&mark, &true);
        keep_alive(&e, &mark, plan.pay_by);
        PlanDiscarded {
            period: plan.period,
            by: caller,
        }
        .publish(&e);
        Ok(())
    }

    /// Returns true if a plan for `period` was discarded. Its payments were uploaded and are
    /// public, so until the run's `pay_by` only the employer may `settle` that run.
    ///
    /// # Arguments
    ///
    /// * `period` - The month, `YYYYMM`.
    ///
    /// # Authorization
    ///
    /// Anyone may call.
    pub fn plan_discarded(e: Env, period: u32) -> bool {
        e.storage().persistent().has(&DataKey::Discarded(period))
    }

    /// Returns the payday plan.
    ///
    /// # Authorization
    ///
    /// Anyone may call.
    ///
    /// # Errors
    ///
    /// * `NoPlan` - No plan exists.
    pub fn get_plan(e: Env) -> Result<Plan, Error> {
        load_plan(&e)
    }

    /// Returns the contracts and values the vault uses to check plans.
    ///
    /// # Authorization
    ///
    /// Anyone may call.
    ///
    /// # Errors
    ///
    /// * `ChecksNotSet` - Not set (a vault created by an older factory).
    pub fn get_checks(e: Env) -> Result<Checks, Error> {
        checks(&e)
    }
}
