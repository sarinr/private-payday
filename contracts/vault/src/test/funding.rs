//! Funding a committed run from the vault's own balance, surplus and sweeps.
use super::*;

const P: u32 = 202612;

fn open_team(n: usize) -> (H, StdVec<Terms>) {
    let mut h = H::new();
    let ts: StdVec<Terms> = (0..n).map(|i| h.hire(100_0000000 + i as u128, P)).collect();
    h.open(P);
    (h, ts)
}

fn mint(h: &H, to: &Address, amount: i128) {
    StellarAssetClient::new(&h.e, &h.usdc).mint(to, &amount);
}

#[test]
fn fund_from_balance_waits_then_funds_exactly() {
    let (h, ts) = open_team(2);
    let (total, r) = h.funding(&ts);
    h.v.commit_funding(&P, &total, &r);
    assert_eq!(h.v.get_commitment(&P).total, total);
    // Nothing arrived yet.
    assert_eq!(
        h.v.try_fund_from_balance(&P),
        Err(Ok(Error::InsufficientBalance))
    );
    // Too little.
    mint(&h, &h.vault, total - 1);
    assert_eq!(
        h.v.try_fund_from_balance(&P),
        Err(Ok(Error::InsufficientBalance))
    );
    assert_eq!(h.status(P), RunStatus::Open);
    // Enough; anyone may trigger it.
    mint(&h, &h.vault, 1);
    let escrow = h.usdc_balance(&h.token);
    h.e.set_auths(&[]);
    h.v.fund_from_balance(&P);
    h.e.mock_all_auths();
    assert_eq!(h.status(P), RunStatus::Funded);
    assert_eq!(h.v.get_run(&P).total, total);
    assert_eq!(h.usdc_balance(&h.token), escrow + total);
    assert_eq!(h.usdc_balance(&h.vault), 0);
    assert_eq!(h.v.try_get_commitment(&P), Err(Ok(Error::NoCommitment)));
    assert_eq!(
        h.v.try_fund_from_balance(&P),
        Err(Ok(Error::InvalidRunStatus))
    );
}

#[test]
fn fund_from_balance_keeps_surplus_and_sweeps_only_surplus() {
    let (h, ts) = open_team(2);
    let (total, r) = h.funding(&ts);
    h.v.commit_funding(&P, &total, &r);
    let stranger = Address::generate(&h.e);
    mint(&h, &stranger, 50);
    SepClient::new(&h.e, &h.usdc).transfer(&stranger, &h.vault, &50);
    mint(&h, &h.vault, total + 30);
    // Committed money is reserved.
    assert_eq!(h.v.get_surplus(), 80);
    assert_eq!(
        h.v.try_sweep_surplus(&81),
        Err(Ok(Error::InsufficientBalance))
    );
    assert_eq!(h.v.try_sweep_surplus(&0), Err(Ok(Error::InvalidAmount)));
    h.v.fund_from_balance(&P);
    assert_eq!(h.v.get_surplus(), 80);
    let before = h.usdc_balance(&h.employer);
    h.v.sweep_surplus(&80);
    assert_eq!(h.usdc_balance(&h.employer), before + 80);
    assert_eq!(h.v.get_surplus(), 0);
    // The confidential escrow is never part of the surplus.
    assert_eq!(
        h.v.try_sweep_surplus(&1),
        Err(Ok(Error::InsufficientBalance))
    );
}

#[test]
fn sweep_needs_employer() {
    let (h, _) = open_team(1);
    mint(&h, &h.vault, 10);
    h.e.set_auths(&[]);
    assert!(h.v.try_sweep_surplus(&10).is_err());
}

#[test]
fn commit_funding_checks_like_fund_run() {
    let (h, ts) = open_team(2);
    let (total, r) = h.funding(&ts);
    assert_eq!(
        h.v.try_commit_funding(&P, &(total + 1), &r),
        Err(Ok(Error::FundingMismatch))
    );
    assert_eq!(
        h.v.try_commit_funding(&P, &0, &r),
        Err(Ok(Error::FundingMismatch))
    );
    assert_eq!(
        h.v.try_commit_funding(&P, &total, &BytesN::from_array(&h.e, &[0xff; 32])),
        Err(Ok(Error::InvalidScalar))
    );
    assert_eq!(
        h.v.try_commit_funding(&202701, &total, &r),
        Err(Ok(Error::RunNotFound))
    );
    h.e.set_auths(&[]);
    assert!(h.v.try_commit_funding(&P, &total, &r).is_err());
    h.e.mock_all_auths();
    h.v.commit_funding(&P, &total, &r);
    // Replacing keeps one reservation.
    h.v.commit_funding(&P, &total, &r);
    mint(&h, &h.vault, total);
    assert_eq!(h.v.get_surplus(), 0);
}

#[test]
fn cancel_drops_the_commitment_and_reopen_needs_a_new_one() {
    let (mut h, ts) = open_team(2);
    let (total, r) = h.funding(&ts);
    h.v.commit_funding(&P, &total, &r);
    mint(&h, &h.vault, total);
    h.v.cancel_run(&P);
    assert_eq!(h.v.try_get_commitment(&P), Err(Ok(Error::NoCommitment)));
    assert_eq!(h.v.get_surplus(), total);
    // Reopen with a third worker: the roster and its sum differ.
    let t3 = h.hire(7_0000000, P);
    h.open(P);
    assert_eq!(h.v.try_fund_from_balance(&P), Err(Ok(Error::NoCommitment)));
    let mut all = ts.clone();
    all.push(t3);
    let (total2, r2) = h.funding(&all);
    assert_eq!(
        h.v.try_commit_funding(&P, &total, &r),
        Err(Ok(Error::FundingMismatch))
    );
    h.v.commit_funding(&P, &total2, &r2);
    mint(&h, &h.vault, total2 - total);
    h.v.fund_from_balance(&P);
    assert_eq!(h.status(P), RunStatus::Funded);
}

#[test]
fn fund_run_drops_a_commitment() {
    let (h, ts) = open_team(1);
    let (total, r) = h.funding(&ts);
    h.v.commit_funding(&P, &total, &r);
    mint(&h, &h.vault, total);
    h.v.fund_run(&P, &total, &r);
    assert_eq!(h.v.try_get_commitment(&P), Err(Ok(Error::NoCommitment)));
    // The money that arrived for the commitment is now surplus.
    assert_eq!(h.v.get_surplus(), total);
}

#[test]
fn fund_run_and_fund_from_balance_publish_the_same_run_events() {
    let (h, ts) = open_team(1);
    let (total, r) = h.funding(&ts);
    h.v.commit_funding(&P, &total, &r);
    mint(&h, &h.vault, total);
    h.v.fund_from_balance(&P);
    let run = h.v.get_run(&P);
    assert_eq!((run.total, run.r_sum.clone()), (total, r));
    assert!(run.funded_at > 0);
}
