//! One test per contract error code.
use super::*;

const P: u32 = 202612;
const SALARY: u128 = 5_000_0000000;

/// A funded run for `P` with one hired worker.
fn funded() -> (H, Terms) {
    let mut h = H::new();
    let t = h.hire(SALARY, P);
    h.open(P);
    h.fund(P, core::slice::from_ref(&t));
    (h, t)
}

#[test]
fn err_01_not_employer() {
    let mut h = H::new();
    let t = h.hire(SALARY, P);
    let stranger = Address::generate(&h.e);
    assert_eq!(
        h.v.try_end_agreement(&stranger, &t.id, &P),
        Err(Ok(Error::NotEmployer))
    );
}

#[test]
fn err_02_not_worker() {
    let mut h = H::new();
    let c = commit(&h.e, SALARY, &h.rng.scalar());
    let s = h.sealed();
    let emp = h.employer.clone();
    assert_eq!(
        h.v.try_offer_agreement(&emp, &c, &s, &P),
        Err(Ok(Error::NotWorker))
    );
    let vault = h.vault.clone();
    assert_eq!(
        h.v.try_offer_agreement(&vault, &c, &s, &P),
        Err(Ok(Error::NotWorker))
    );
}

#[test]
fn err_03_already_open() {
    let mut h = H::new();
    let data = h.register_data();
    assert_eq!(h.v.try_open_account(&data), Err(Ok(Error::AlreadyOpen)));
}

#[test]
fn err_04_agreement_not_found() {
    let mut h = H::new();
    let c = commit(&h.e, SALARY, &h.rng.scalar());
    assert_eq!(
        h.v.try_accept_agreement(&99, &c),
        Err(Ok(Error::AgreementNotFound))
    );
    assert_eq!(
        h.v.try_get_agreement(&99),
        Err(Ok(Error::AgreementNotFound))
    );
    assert_eq!(
        h.v.try_withdraw_offer(&99),
        Err(Ok(Error::AgreementNotFound))
    );
}

#[test]
fn err_05_invalid_agreement_status() {
    let mut h = H::new();
    let t = h.hire(SALARY, P);
    assert_eq!(
        h.v.try_accept_agreement(&t.id, &t.c),
        Err(Ok(Error::InvalidAgreementStatus))
    );
    assert_eq!(
        h.v.try_decline_agreement(&t.id),
        Err(Ok(Error::InvalidAgreementStatus))
    );
    assert_eq!(
        h.v.try_withdraw_offer(&t.id),
        Err(Ok(Error::InvalidAgreementStatus))
    );
    let w = h.worker();
    let o = h.offer(&w, SALARY, P);
    let emp = h.employer.clone();
    assert_eq!(
        h.v.try_end_agreement(&emp, &o.id, &P),
        Err(Ok(Error::InvalidAgreementStatus))
    );
}

#[test]
fn err_06_commitment_mismatch() {
    let mut h = H::new();
    let w = h.worker();
    let t = h.offer(&w, SALARY, P);
    let other = commit(&h.e, SALARY, &h.rng.scalar());
    assert_eq!(
        h.v.try_accept_agreement(&t.id, &other),
        Err(Ok(Error::CommitmentMismatch))
    );
}

#[test]
fn err_07_invalid_commitment() {
    let mut h = H::new();
    let w = h.worker();
    let s = h.sealed();
    // Identity.
    let zero = BytesN::from_array(&h.e, &[0u8; 64]);
    assert_eq!(
        h.v.try_offer_agreement(&w, &zero, &s, &P),
        Err(Ok(Error::InvalidCommitment))
    );
    // Off-curve: a valid point with y changed by one.
    let mut b = commit(&h.e, SALARY, &h.rng.scalar()).to_array();
    b[63] ^= 1;
    let off = BytesN::from_array(&h.e, &b);
    assert_eq!(
        h.v.try_offer_agreement(&w, &off, &s, &P),
        Err(Ok(Error::InvalidCommitment))
    );
    // Non-canonical: x ≥ r_mod.
    let mut nc = [0xffu8; 64];
    nc[32..].copy_from_slice(&commit(&h.e, 1, &h.rng.scalar()).to_array()[32..]);
    let nc = BytesN::from_array(&h.e, &nc);
    assert_eq!(
        h.v.try_offer_agreement(&w, &nc, &s, &P),
        Err(Ok(Error::InvalidCommitment))
    );
}

#[test]
fn err_08_worker_not_registered() {
    let mut h = H::new();
    let w = Address::generate(&h.e);
    let c = commit(&h.e, SALARY, &h.rng.scalar());
    let s = h.sealed();
    assert_eq!(
        h.v.try_offer_agreement(&w, &c, &s, &P),
        Err(Ok(Error::WorkerNotRegistered))
    );
}

#[test]
fn err_09_too_many_agreements() {
    let mut h = H::new();
    for i in 0..MAX_ACTIVE {
        if i % 2 == 0 {
            h.hire(SALARY, P);
        } else {
            let w = h.worker();
            h.offer(&w, SALARY, P);
        }
    }
    let w = h.worker();
    let c = commit(&h.e, SALARY, &h.rng.scalar());
    let s = h.sealed();
    assert_eq!(
        h.v.try_offer_agreement(&w, &c, &s, &P),
        Err(Ok(Error::TooManyAgreements))
    );
}

#[test]
fn err_10_end_too_early() {
    let mut h = H::new();
    let t = h.hire(SALARY, P);
    h.open(P);
    // Employer: not before the next unopened period.
    let emp = h.employer.clone();
    assert_eq!(
        h.v.try_end_agreement(&emp, &t.id, &P),
        Err(Ok(Error::EndTooEarly))
    );
    // Worker: not before the last opened period.
    assert_eq!(
        h.v.try_end_agreement(&t.worker, &t.id, &202611),
        Err(Ok(Error::EndTooEarly))
    );
}

#[test]
fn err_11_invalid_scalar() {
    let (mut h, t) = funded();
    let (d, _) = h.payment(&t, t.v);
    let q = b32(&h.e, &Q);
    assert_eq!(
        h.v.try_settle(&P, &t.id, &d, &q),
        Err(Ok(Error::InvalidScalar))
    );
    let max = b32(&h.e, &[0xff; 32]);
    assert_eq!(
        h.v.try_settle(&P, &t.id, &d, &max),
        Err(Ok(Error::InvalidScalar))
    );
    // r_sum ≥ q is rejected at funding too.
    let mut h2 = H::new();
    let t2 = h2.hire(SALARY, P);
    h2.open(P);
    let q2 = b32(&h2.e, &Q);
    assert_eq!(
        h2.v.try_fund_run(&P, &(t2.v as i128), &q2),
        Err(Ok(Error::InvalidScalar))
    );
}

#[test]
fn err_12_invalid_period() {
    let mut h = H::new();
    let w = h.worker();
    let c = commit(&h.e, SALARY, &h.rng.scalar());
    let s = h.sealed();
    assert_eq!(
        h.v.try_offer_agreement(&w, &c, &s, &202613),
        Err(Ok(Error::InvalidPeriod))
    );
    let pay_by = T0 + DAY;
    assert_eq!(
        h.v.try_open_run(&202600, &pay_by),
        Err(Ok(Error::InvalidPeriod))
    );
    // An end date may only move earlier.
    let t = h.hire(SALARY, P);
    h.v.end_agreement(&t.worker, &t.id, &202703);
    assert_eq!(
        h.v.try_end_agreement(&t.worker, &t.id, &202704),
        Err(Ok(Error::InvalidPeriod))
    );
}

#[test]
fn err_13_period_out_of_order() {
    let mut h = H::new();
    let t = h.hire(SALARY, P);
    h.open(P);
    let pay_by = T0 + DAY;
    // Skipping a month.
    assert_eq!(
        h.v.try_open_run(&202702, &pay_by),
        Err(Ok(Error::PeriodOutOfOrder))
    );
    // Offer starting at or before the last opened period.
    let w = h.worker();
    let c = commit(&h.e, SALARY, &h.rng.scalar());
    let s = h.sealed();
    assert_eq!(
        h.v.try_offer_agreement(&w, &c, &s, &P),
        Err(Ok(Error::PeriodOutOfOrder))
    );
    // Offer made earlier, accepted after its start period opened.
    let mut h2 = H::new();
    let w2 = h2.worker();
    let o = h2.offer(&w2, SALARY, P);
    h2.open(P);
    assert_eq!(
        h2.v.try_accept_agreement(&o.id, &o.c),
        Err(Ok(Error::PeriodOutOfOrder))
    );
    // Cancelling an open run that is not the latest.
    let _ = t;
    h.v.open_run(&202701, &pay_by);
    assert_eq!(h.v.try_cancel_run(&P), Err(Ok(Error::PeriodOutOfOrder)));
}

#[test]
fn err_14_pay_by_in_past() {
    let h = H::new();
    assert_eq!(h.v.try_open_run(&P, &T0), Err(Ok(Error::PayByInPast)));
    assert_eq!(h.v.try_open_run(&P, &(T0 - 1)), Err(Ok(Error::PayByInPast)));
}

#[test]
fn err_15_run_not_found() {
    let mut h = H::new();
    let t = h.hire(SALARY, P);
    let (d, delta) = h.payment(&t, t.v);
    assert_eq!(
        h.v.try_settle(&P, &t.id, &d, &delta),
        Err(Ok(Error::RunNotFound))
    );
    assert_eq!(h.v.try_get_run(&P), Err(Ok(Error::RunNotFound)));
    assert_eq!(
        h.v.try_fund_run(&P, &1, &delta),
        Err(Ok(Error::RunNotFound))
    );
    assert_eq!(h.v.try_cancel_run(&P), Err(Ok(Error::RunNotFound)));
}

#[test]
fn err_16_invalid_run_status() {
    let mut h = H::new();
    let t = h.hire(SALARY, P);
    h.open(P);
    // Settle before funding.
    let (d, delta) = h.payment(&t, t.v);
    assert_eq!(
        h.v.try_settle(&P, &t.id, &d, &delta),
        Err(Ok(Error::InvalidRunStatus))
    );
    assert_eq!(
        h.v.try_release_item(&P, &t.id),
        Err(Ok(Error::InvalidRunStatus))
    );
    h.fund(P, core::slice::from_ref(&t));
    // Fund twice, cancel when funded.
    let (total, r) = h.funding(core::slice::from_ref(&t));
    assert_eq!(
        h.v.try_fund_run(&P, &total, &r),
        Err(Ok(Error::InvalidRunStatus))
    );
    assert_eq!(h.v.try_cancel_run(&P), Err(Ok(Error::InvalidRunStatus)));
}

#[test]
fn err_17_funding_mismatch() {
    let mut h = H::new();
    let t = h.hire(SALARY, P);
    h.open(P);
    let (total, r) = h.funding(core::slice::from_ref(&t));
    assert_eq!(
        h.v.try_fund_run(&P, &(total - 1), &r),
        Err(Ok(Error::FundingMismatch))
    );
    assert_eq!(
        h.v.try_fund_run(&P, &(total + 1), &r),
        Err(Ok(Error::FundingMismatch))
    );
    assert_eq!(
        h.v.try_fund_run(&P, &0, &r),
        Err(Ok(Error::FundingMismatch))
    );
    let wrong_r = b32(&h.e, &h.rng.scalar());
    assert_eq!(
        h.v.try_fund_run(&P, &total, &wrong_r),
        Err(Ok(Error::FundingMismatch))
    );
    // Unchanged after the failures.
    assert_eq!(h.status(P), RunStatus::Open);
    h.v.fund_run(&P, &total, &r);
}

#[test]
fn err_18_item_not_found() {
    let (mut h, _t) = funded();
    // A worker hired after the run opened is not on its roster.
    let late = h.hire(SALARY, 202701);
    let (d, delta) = h.payment(&late, late.v);
    assert_eq!(
        h.v.try_settle(&P, &late.id, &d, &delta),
        Err(Ok(Error::ItemNotFound))
    );
}

#[test]
fn err_19_item_not_pending() {
    let (mut h, t) = funded();
    h.settle(P, &t);
    let (d, delta) = h.payment(&t, t.v);
    assert_eq!(
        h.v.try_settle(&P, &t.id, &d, &delta),
        Err(Ok(Error::InvalidRunStatus))
    );
    // With a second worker the run stays funded, so the item check is reached.
    let mut h = H::new();
    let a = h.hire(SALARY, P);
    let b = h.hire(SALARY, P);
    h.open(P);
    h.fund(P, &[a.clone(), b.clone()]);
    h.settle(P, &a);
    let (d, delta) = h.payment(&a, a.v);
    assert_eq!(
        h.v.try_settle(&P, &a.id, &d, &delta),
        Err(Ok(Error::ItemNotPending))
    );
    assert_eq!(
        h.v.try_release_item(&P, &a.id),
        Err(Ok(Error::ItemNotPending))
    );
    assert_eq!(
        h.v.try_reclaim_item(&P, &a.id, &d, &delta),
        Err(Ok(Error::ItemNotPending))
    );
}

#[test]
fn err_20_payment_does_not_match_agreement() {
    let (mut h, t) = funded();
    for amount in [t.v - 1, t.v + 1, 0, t.v * 2] {
        let (d, delta) = h.payment(&t, amount);
        assert_eq!(
            h.v.try_settle(&P, &t.id, &d, &delta),
            Err(Ok(Error::PaymentDoesNotMatchAgreement))
        );
    }
    // Right amount, wrong delta.
    let (d, _) = h.payment(&t, t.v);
    let bad = b32(&h.e, &h.rng.scalar());
    assert_eq!(
        h.v.try_settle(&P, &t.id, &d, &bad),
        Err(Ok(Error::PaymentDoesNotMatchAgreement))
    );
}

#[test]
fn err_21_reclaim_not_allowed() {
    let (mut h, t) = funded();
    let (d, delta) = h.payment(&t, t.v);
    assert_eq!(
        h.v.try_reclaim_item(&P, &t.id, &d, &delta),
        Err(Ok(Error::ReclaimNotAllowed))
    );
    let pay_by = h.v.get_run(&P).pay_by;
    h.set_time(pay_by + DELAY);
    assert_eq!(
        h.v.try_reclaim_item(&P, &t.id, &d, &delta),
        Err(Ok(Error::ReclaimNotAllowed))
    );
    h.set_time(pay_by + DELAY + 1);
    h.v.reclaim_item(&P, &t.id, &d, &delta);
}

#[test]
fn err_22_malformed_transfer_data() {
    let (mut h, t) = funded();
    let (_, delta) = h.payment(&t, t.v);
    // A valid XDR value of the wrong shape.
    let wrong = (1u32, 2u32).to_xdr(&h.e);
    assert_eq!(
        h.v.try_settle(&P, &t.id, &wrong, &delta),
        Err(Ok(Error::MalformedTransferData))
    );
    // C_transfer off the curve.
    let mut b = commit(&h.e, t.v, &h.rng.scalar()).to_array();
    b[63] ^= 1;
    let d = h.transfer_data(BytesN::from_array(&h.e, &b));
    assert_eq!(
        h.v.try_settle(&P, &t.id, &d, &delta),
        Err(Ok(Error::MalformedTransferData))
    );
}
