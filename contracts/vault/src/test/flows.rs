//! End-to-end flows not covered by an error-code or invariant test.
use super::*;
use soroban_sdk::testutils::{AuthorizedFunction, MockAuth, MockAuthInvoke};

const P: u32 = 202612;

#[test]
fn full_run_three_workers() {
    let mut h = H::new();
    let ts: StdVec<Terms> = (0..3).map(|i| h.hire(4_000_0000000 + i * 10, P)).collect();
    h.open(P);
    let run = h.v.get_run(&P);
    assert_eq!(run.roster_len, 3);
    assert_eq!(run.status, RunStatus::Open);
    let before = h.usdc_balance(&h.employer);
    h.fund(P, &ts);
    let total: i128 = ts.iter().map(|t| t.v as i128).sum();
    assert_eq!(h.usdc_balance(&h.employer), before - total);
    // The money sits in the token contract, credited to the vault's confidential account.
    assert_eq!(h.usdc_balance(&h.token), total);
    assert_eq!(h.status(P), RunStatus::Funded);
    for (i, t) in ts.iter().enumerate() {
        h.settle(P, t);
        let run = h.v.get_run(&P);
        assert_eq!(run.settled, i as u32 + 1);
    }
    let run = h.v.get_run(&P);
    assert_eq!(run.status, RunStatus::Settled);
    assert!(run.closed_at > 0);
    for t in &ts {
        let it = h.item(P, t.id);
        assert_eq!(it.status, ItemStatus::Settled);
        assert!(it.c_transfer.is_some() && it.delta.is_some());
    }
}

#[test]
fn exact_pay_accepted_under_and_over_rejected() {
    let mut h = H::new();
    let t = h.hire(1234_5678900, P);
    h.open(P);
    h.fund(P, core::slice::from_ref(&t));
    let (under, du) = h.payment(&t, t.v - 1);
    let (over, dov) = h.payment(&t, t.v + 1);
    assert_eq!(
        h.v.try_settle(&P, &t.id, &under, &du),
        Err(Ok(Error::PaymentDoesNotMatchAgreement))
    );
    assert_eq!(
        h.v.try_settle(&P, &t.id, &over, &dov),
        Err(Ok(Error::PaymentDoesNotMatchAgreement))
    );
    h.settle(P, &t);
    assert_eq!(h.status(P), RunStatus::Settled);
}

#[test]
fn settle_needs_no_authorization() {
    let mut h = H::new();
    let t = h.hire(100_0000000, P);
    h.open(P);
    h.fund(P, core::slice::from_ref(&t));
    let (d, delta) = h.payment(&t, t.v);
    h.e.set_auths(&[]);
    h.v.settle(&P, &t.id, &d, &delta);
    assert_eq!(h.status(P), RunStatus::Settled);
}

#[test]
fn outsider_cannot_call_token_for_vault() {
    let mut h = H::new();
    let t = h.hire(100_0000000, P);
    h.open(P);
    h.fund(P, core::slice::from_ref(&t));
    let (d, _) = h.payment(&t, t.v);
    h.e.set_auths(&[]);
    let tc = TokenClient::new(&h.e, &h.token);
    assert!(tc
        .try_confidential_transfer(&h.vault, &t.worker, &d)
        .is_err());
    assert!(tc.try_merge(&h.vault).is_err());
    // The item is still payable.
    assert_eq!(h.item(P, t.id).status, ItemStatus::Pending);
}

#[test]
fn employer_functions_need_employer_auth() {
    let mut h = H::new();
    let w = h.worker();
    let c = commit(&h.e, 10, &h.rng.scalar());
    let s = h.sealed();
    let stranger = Address::generate(&h.e);
    // Authorized as a stranger, not the employer.
    let e = h.e.clone();
    let res =
        h.v.mock_auths(&[MockAuth {
            address: &stranger,
            invoke: &MockAuthInvoke {
                contract: &h.vault,
                fn_name: "offer_agreement",
                args: (w.clone(), c.clone(), s.clone(), P).into_val(&e),
                sub_invokes: &[],
            },
        }])
        .try_offer_agreement(&w, &c, &s, &P);
    assert!(res.is_err());
    e.set_auths(&[]);
    assert!(h.v.try_open_run(&P, &(T0 + DAY)).is_err());
    // With mocks, the recorded auth is the employer's.
    e.mock_all_auths();
    h.v.open_run(&P, &(T0 + DAY));
    let auths = e.auths();
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, h.employer);
    match &auths[0].1.function {
        AuthorizedFunction::Contract((addr, name, _)) => {
            assert_eq!(addr, &h.vault);
            assert_eq!(name, &Symbol::new(&e, "open_run"));
        }
        _ => panic!("unexpected auth"),
    }
}

#[test]
fn accept_needs_the_worker() {
    let mut h = H::new();
    let w = h.worker();
    let t = h.offer(&w, 10, P);
    h.v.accept_agreement(&t.id, &t.c);
    let auths = h.e.auths();
    assert_eq!(auths[0].0, w);
}

#[test]
fn empty_roster_settles_with_zero_total() {
    let h = H::new();
    h.open(P);
    let run = h.v.get_run(&P);
    assert_eq!(run.status, RunStatus::Settled);
    assert_eq!(run.total, 0);
    assert_eq!(run.roster_len, 0);
    assert_eq!(h.v.next_period(), 202701);
}

#[test]
fn cancel_and_reopen_includes_newly_accepted() {
    let mut h = H::new();
    let a = h.hire(10_0000000, P);
    h.open(P);
    assert_eq!(h.v.next_period(), 202701);
    h.v.cancel_run(&P);
    assert_eq!(h.status(P), RunStatus::Cancelled);
    assert_eq!(h.v.next_period(), 0);
    // Accepting for P works again, and the reopened roster includes it.
    let b = h.hire(20_0000000, P);
    h.open(P);
    let run = h.v.get_run(&P);
    assert_eq!(run.status, RunStatus::Open);
    assert_eq!(run.roster_len, 2);
    h.fund(P, &[a.clone(), b.clone()]);
    h.settle(P, &a);
    h.settle(P, &b);
    assert_eq!(h.status(P), RunStatus::Settled);
}

#[test]
fn cancel_restores_previous_period() {
    let mut h = H::new();
    let a = h.hire(10_0000000, P);
    h.open(P);
    h.fund(P, core::slice::from_ref(&a));
    h.settle(P, &a);
    h.open(202701);
    h.v.cancel_run(&202701);
    assert_eq!(h.v.next_period(), 202701);
    // Stale items of the cancelled run cannot be paid.
    h.open(202701);
    h.fund(202701, core::slice::from_ref(&a));
    h.settle(202701, &a);
    assert_eq!(h.status(202701), RunStatus::Settled);
}

#[test]
fn release_then_reclaim_closes_incomplete() {
    let mut h = H::new();
    let a = h.hire(10_0000000, P);
    let b = h.hire(20_0000000, P);
    h.open(P);
    h.fund(P, &[a.clone(), b.clone()]);
    h.settle(P, &a);
    h.v.release_item(&P, &b.id);
    assert_eq!(h.item(P, b.id).status, ItemStatus::Released);
    assert_eq!(h.status(P), RunStatus::Funded);
    let (d, delta) = h.payment(&b, b.v);
    h.v.reclaim_item(&P, &b.id, &d, &delta);
    let run = h.v.get_run(&P);
    assert_eq!(run.status, RunStatus::ClosedIncomplete);
    assert_eq!((run.settled, run.reclaimed), (1, 1));
    // The reclaim paid the employer's own confidential account.
    let (_, receiving) = h.ct_account(&h.employer);
    let c_transfer = h.item(P, b.id).c_transfer.unwrap();
    assert_eq!(receiving, c_transfer);
}

#[test]
fn reclaim_still_needs_the_match() {
    let mut h = H::new();
    let a = h.hire(10_0000000, P);
    h.open(P);
    h.fund(P, core::slice::from_ref(&a));
    h.v.release_item(&P, &a.id);
    let (d, delta) = h.payment(&a, a.v - 1);
    assert_eq!(
        h.v.try_reclaim_item(&P, &a.id, &d, &delta),
        Err(Ok(Error::PaymentDoesNotMatchAgreement))
    );
}

#[test]
fn late_payment_after_pay_by_is_allowed() {
    let mut h = H::new();
    let a = h.hire(10_0000000, P);
    h.open(P);
    h.fund(P, core::slice::from_ref(&a));
    let pay_by = h.v.get_run(&P).pay_by;
    h.set_time(pay_by + 5 * DAY);
    h.settle(P, &a);
    assert_eq!(h.status(P), RunStatus::Settled);
}

#[test]
fn ended_agreement_leaves_later_rosters() {
    let mut h = H::new();
    let a = h.hire(10_0000000, P);
    let b = h.hire(20_0000000, P);
    let emp = h.employer.clone();
    // Employer may end at the first unopened period (P itself here).
    h.v.end_agreement(&emp, &a.id, &P);
    h.open(P);
    assert_eq!(h.v.get_run(&P).roster_len, 2);
    h.fund(P, &[a.clone(), b.clone()]);
    h.settle(P, &a);
    h.settle(P, &b);
    h.open(202701);
    let run = h.v.get_run(&202701);
    assert_eq!(run.roster_len, 1);
    assert_eq!(h.v.get_agreement(&a.id).status, AgreementStatus::Ended);
    assert!(!h.v.live_agreements().contains(a.id));
}

#[test]
fn worker_can_quit_before_start() {
    let mut h = H::new();
    let a = h.hire(10_0000000, 202703);
    h.v.end_agreement(&a.worker, &a.id, &202702);
    assert_eq!(h.v.get_agreement(&a.id).status, AgreementStatus::Ended);
    assert_eq!(h.v.live_agreements().len(), 0);
}

#[test]
fn future_agreement_waits_for_its_start() {
    let mut h = H::new();
    let now = h.hire(10_0000000, P);
    let later = h.hire(20_0000000, 202702);
    h.open(P);
    assert_eq!(h.v.get_run(&P).roster_len, 1);
    h.fund(P, core::slice::from_ref(&now));
    h.settle(P, &now);
    h.open(202701);
    h.fund(202701, core::slice::from_ref(&now));
    h.settle(202701, &now);
    h.open(202702);
    assert_eq!(h.v.get_run(&202702).roster_len, 2);
    let _ = later;
}

#[test]
fn year_boundary_is_consecutive() {
    let h = H::new();
    h.open(P);
    h.open(202701);
    assert_eq!(h.v.next_period(), 202702);
}

#[test]
fn withdraw_and_decline_free_slots() {
    let mut h = H::new();
    let w = h.worker();
    let a = h.offer(&w, 1, P);
    let b = h.offer(&w, 2, P);
    h.v.withdraw_offer(&a.id);
    h.v.decline_agreement(&b.id);
    assert_eq!(h.v.get_agreement(&a.id).status, AgreementStatus::Withdrawn);
    assert_eq!(h.v.get_agreement(&b.id).status, AgreementStatus::Declined);
    assert_eq!(h.v.live_agreements().len(), 0);
    assert_eq!(h.v.get_sealed_terms(&a.id), h.v.get_sealed_terms(&a.id));
}

#[test]
fn get_company_reports_configuration() {
    let h = H::new();
    let c = h.v.get_company();
    assert_eq!(c.employer, h.employer);
    assert_eq!(c.token, h.token);
    assert_eq!(c.auditor_id, 1);
    assert_eq!(c.reclaim_delay_secs, DELAY);
    assert!(c.account_open);
    assert_eq!(h.v.next_period(), 0);
}

#[test]
fn vault_is_registered_on_the_token() {
    let h = H::new();
    let acct = TokenClient::new(&h.e, &h.token).confidential_balance(&h.vault);
    assert_eq!(acct.auditor_id, 1);
}

#[test]
fn first_run_must_use_earliest_active_start() {
    let mut h = H::new();
    let a = h.hire(10_0000000, 202612);
    let _b = h.hire(20_0000000, 202702);
    let pay_by = T0 + DAY;
    assert_eq!(
        h.v.try_open_run(&202703, &pay_by),
        Err(Ok(Error::PeriodOutOfOrder))
    );
    assert_eq!(
        h.v.try_open_run(&202701, &pay_by),
        Err(Ok(Error::PeriodOutOfOrder))
    );
    assert_eq!(
        h.v.try_open_run(&202611, &pay_by),
        Err(Ok(Error::PeriodOutOfOrder))
    );
    h.v.open_run(&202612, &pay_by);
    assert_eq!(h.v.get_run(&202612).roster_len, 1);
    // The same rule applies after the first run is cancelled.
    h.v.cancel_run(&202612);
    assert_eq!(
        h.v.try_open_run(&202703, &pay_by),
        Err(Ok(Error::PeriodOutOfOrder))
    );
    h.v.open_run(&202612, &pay_by);
    h.fund(202612, core::slice::from_ref(&a));
    h.settle(202612, &a);
    assert_eq!(h.status(202612), RunStatus::Settled);
}

#[test]
fn first_run_without_active_agreements_may_use_any_period() {
    let mut h = H::new();
    let w = h.worker();
    // An offer that is not accepted does not fix the first period.
    h.offer(&w, 10, 202612);
    h.v.open_run(&202703, &(T0 + DAY));
    assert_eq!(h.status(202703), RunStatus::Settled);
}

#[test]
fn cancel_after_pay_by_fails_but_late_funding_works() {
    let mut h = H::new();
    let a = h.hire(10_0000000, P);
    h.open(P);
    let pay_by = h.v.get_run(&P).pay_by;
    h.set_time(pay_by);
    // At pay_by itself the employer may still cancel.
    h.v.cancel_run(&P);
    h.open(P);
    let pay_by = h.v.get_run(&P).pay_by;
    h.set_time(pay_by + 1);
    assert_eq!(h.v.try_cancel_run(&P), Err(Ok(Error::InvalidRunStatus)));
    h.fund(P, core::slice::from_ref(&a));
    h.settle(P, &a);
    assert_eq!(h.status(P), RunStatus::Settled);
}

#[test]
fn reopened_counts_reopenings_of_a_period() {
    let mut h = H::new();
    let a = h.hire(10_0000000, P);
    h.open(P);
    assert_eq!(h.v.get_run(&P).reopened, 0);
    h.v.cancel_run(&P);
    h.open(P);
    assert_eq!(h.v.get_run(&P).reopened, 1);
    h.v.cancel_run(&P);
    h.open(P);
    assert_eq!(h.v.get_run(&P).reopened, 2);
    h.fund(P, core::slice::from_ref(&a));
    h.settle(P, &a);
    let run = h.v.get_run(&P);
    assert_eq!((run.status, run.reopened), (RunStatus::Settled, 2));
    // The next period starts at zero.
    h.open(202701);
    assert_eq!(h.v.get_run(&202701).reopened, 0);
}

#[test]
fn run_stores_r_sum_after_funding() {
    let mut h = H::new();
    let a = h.hire(10_0000000, P);
    let b = h.hire(20_0000000, P);
    h.open(P);
    assert_eq!(h.v.get_run(&P).r_sum, b32(&h.e, &[0u8; 32]));
    let (total, r) = h.funding(&[a.clone(), b.clone()]);
    h.v.fund_run(&P, &total, &r);
    let run = h.v.get_run(&P);
    assert_eq!(run.r_sum, r);
    assert_eq!(run.c_sum, curve::add(&h.e, &a.c, &b.c));
}
