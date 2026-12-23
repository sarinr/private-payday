//! One named test per invariant (docs/ARCHITECTURE.md). `property.rs` checks INV-1 to INV-9
//! again over random action sequences.
use super::*;

const P: u32 = 202612;

#[test]
fn inv_01_settled_only_if_transfer_succeeded() {
    let mut h = H::new();
    let a = h.hire(10_0000000, P);
    h.open(P);
    h.fund(P, core::slice::from_ref(&a));
    let (d, delta) = h.payment(&a, a.v);
    // The token rejects the proof, so the whole settle reverts.
    StubVerifierClient::new(&h.e, &h.verifier).set_ok(&false);
    assert!(h.v.try_settle(&P, &a.id, &d, &delta).is_err());
    assert_eq!(h.item(P, a.id).status, ItemStatus::Pending);
    assert_eq!(h.v.get_run(&P).settled, 0);
    let (_, receiving) = h.ct_account(&a.worker);
    assert_eq!(receiving, curve::identity(&h.e));
    // Accepted, the transfer lands in the worker's receiving balance.
    StubVerifierClient::new(&h.e, &h.verifier).set_ok(&true);
    h.v.settle(&P, &a.id, &d, &delta);
    let (_, receiving) = h.ct_account(&a.worker);
    assert_eq!(Some(receiving), h.item(P, a.id).c_transfer);
}

#[test]
fn inv_02_settled_payment_equals_agreed() {
    let mut h = H::new();
    let a = h.hire(7_777_7777770, P);
    h.open(P);
    h.fund(P, core::slice::from_ref(&a));
    for wrong in [a.v - 10, a.v - 1, a.v + 1, 0] {
        let (d, delta) = h.payment(&a, wrong);
        assert!(h.v.try_settle(&P, &a.id, &d, &delta).is_err());
    }
    let r_t = h.rng.scalar();
    let c_t = commit(&h.e, a.v, &r_t);
    let d = h.transfer_data(c_t.clone());
    let delta = b32(&h.e, &sub_q(&r_t, &a.r_a));
    h.v.settle(&P, &a.id, &d, &delta);
    let it = h.item(P, a.id);
    // Stored values open to the agreed amount.
    assert_eq!(it.c_transfer, Some(c_t));
    assert_eq!(
        commit(&h.e, a.v, &r_t),
        curve::add(&h.e, &a.c, &point(&h.e, &sub_q(&r_t, &a.r_a)))
    );
}

#[test]
fn inv_03_run_settled_iff_every_item_settled() {
    let mut h = H::new();
    let ts: StdVec<Terms> = (0..4).map(|i| h.hire(10_0000000 * (i + 1), P)).collect();
    h.open(P);
    h.fund(P, &ts);
    for (i, t) in ts.iter().enumerate() {
        assert_eq!(h.status(P), RunStatus::Funded, "before item {i}");
        h.settle(P, t);
    }
    assert_eq!(h.status(P), RunStatus::Settled);
    assert!(h
        .v
        .get_items(&P)
        .iter()
        .all(|i| i.status == ItemStatus::Settled));

    // One reclaimed item means the run never becomes Settled.
    let mut h = H::new();
    let a = h.hire(10_0000000, P);
    let b = h.hire(20_0000000, P);
    h.open(P);
    h.fund(P, &[a.clone(), b.clone()]);
    h.v.release_item(&P, &a.id);
    let (d, delta) = h.payment(&a, a.v);
    h.v.reclaim_item(&P, &a.id, &d, &delta);
    assert_eq!(h.status(P), RunStatus::Funded);
    h.settle(P, &b);
    assert_eq!(h.status(P), RunStatus::ClosedIncomplete);
}

#[test]
fn inv_04_roster_is_exactly_the_active_agreements() {
    let mut h = H::new();
    let active = h.hire(1, P);
    let active_open_ended = h.hire(2, 202611 + 1);
    let future = h.hire(3, 202701);
    let w = h.worker();
    let offered = h.offer(&w, 4, P);
    let declined = h.offer(&w, 5, P);
    h.v.decline_agreement(&declined.id);
    let withdrawn = h.offer(&w, 6, P);
    h.v.withdraw_offer(&withdrawn.id);
    let quit = h.hire(7, 202702);
    h.v.end_agreement(&quit.worker, &quit.id, &202701);
    let ends_at_p = h.hire(8, P);
    let emp = h.employer.clone();
    h.v.end_agreement(&emp, &ends_at_p.id, &P);

    h.open(P);
    let roster: StdVec<u32> = h.v.get_items(&P).iter().map(|i| i.agreement_id).collect();
    assert_eq!(
        roster,
        std::vec![active.id, active_open_ended.id, ends_at_p.id]
    );
    // c_sum covers exactly the roster.
    let expect = [&active, &active_open_ended, &ends_at_p]
        .iter()
        .fold(curve::identity(&h.e), |s, t| curve::add(&h.e, &s, &t.c));
    assert_eq!(h.v.get_run(&P).c_sum, expect);
    h.fund(
        P,
        &[active.clone(), active_open_ended.clone(), ends_at_p.clone()],
    );
    for t in [&active, &active_open_ended, &ends_at_p] {
        h.settle(P, t);
    }

    h.open(202701);
    let roster: StdVec<u32> =
        h.v.get_items(&202701)
            .iter()
            .map(|i| i.agreement_id)
            .collect();
    assert_eq!(
        roster,
        std::vec![active.id, active_open_ended.id, future.id]
    );
    assert_eq!(h.v.get_agreement(&quit.id).status, AgreementStatus::Ended);
    assert_eq!(
        h.v.get_agreement(&ends_at_p.id).status,
        AgreementStatus::Ended
    );
    let _ = offered;
}

#[test]
fn inv_05_funded_run_received_exact_sum() {
    let mut h = H::new();
    let ts: StdVec<Terms> = (0..5).map(|i| h.hire(1_000_0000000 + i * 10, P)).collect();
    h.open(P);
    let emp_before = h.usdc_balance(&h.employer);
    let escrow_before = h.usdc_balance(&h.token);
    let (total, r) = h.funding(&ts);
    assert!(h.v.try_fund_run(&P, &(total - 10), &r).is_err());
    h.v.fund_run(&P, &total, &r);
    assert_eq!(total, ts.iter().map(|t| t.v as i128).sum::<i128>());
    assert_eq!(emp_before - h.usdc_balance(&h.employer), total);
    assert_eq!(h.usdc_balance(&h.token) - escrow_before, total);
    assert_eq!(h.usdc_balance(&h.vault), 0);
    assert_eq!(h.v.get_run(&P).total, total);
}

#[test]
fn inv_06_item_resolved_at_most_once() {
    let mut h = H::new();
    let a = h.hire(10_0000000, P);
    let b = h.hire(20_0000000, P);
    let c = h.hire(30_0000000, P);
    h.open(P);
    h.fund(P, &[a.clone(), b.clone(), c.clone()]);
    h.settle(P, &a);
    let (d, delta) = h.payment(&a, a.v);
    assert_eq!(
        h.v.try_settle(&P, &a.id, &d, &delta),
        Err(Ok(Error::ItemNotPending))
    );
    assert_eq!(
        h.v.try_reclaim_item(&P, &a.id, &d, &delta),
        Err(Ok(Error::ItemNotPending))
    );
    h.v.release_item(&P, &b.id);
    let (d, delta) = h.payment(&b, b.v);
    h.v.reclaim_item(&P, &b.id, &d, &delta);
    let (d, delta) = h.payment(&b, b.v);
    assert_eq!(
        h.v.try_settle(&P, &b.id, &d, &delta),
        Err(Ok(Error::ItemNotPending))
    );
    assert_eq!(
        h.v.try_reclaim_item(&P, &b.id, &d, &delta),
        Err(Ok(Error::ItemNotPending))
    );
    let run = h.v.get_run(&P);
    assert_eq!((run.settled, run.reclaimed), (1, 1));
}

#[test]
fn inv_07_vault_funds_move_only_through_settle_and_reclaim() {
    let mut h = H::new();
    let a = h.hire(10_0000000, P);
    let b = h.hire(20_0000000, P);
    h.open(P);
    h.fund(P, &[a.clone(), b.clone()]);
    let escrow = h.usdc_balance(&h.token);
    let vault_ct = h.ct_account(&h.vault);
    // Every non-paying function leaves the vault's balance alone.
    let w = h.worker();
    let o = h.offer(&w, 5, 202701);
    h.v.accept_agreement(&o.id, &o.c);
    let emp = h.employer.clone();
    h.v.end_agreement(&emp, &a.id, &202701);
    h.v.release_item(&P, &b.id);
    h.open(202701);
    h.v.cancel_run(&202701);
    let _ = h.v.get_items(&P);
    assert_eq!(h.ct_account(&h.vault), vault_ct);
    assert_eq!(h.usdc_balance(&h.token), escrow);
    // Outsiders cannot move it through the token.
    let (d, _) = h.payment(&a, a.v);
    h.e.set_auths(&[]);
    let tc = TokenClient::new(&h.e, &h.token);
    assert!(tc.try_confidential_transfer(&h.vault, &w, &d).is_err());
    h.e.mock_all_auths();
    // settle changes it.
    h.settle(P, &a);
    assert_ne!(h.ct_account(&h.vault).0, vault_ct.0);
    // The underlying asset leaves the token only through a withdraw, which the vault never calls.
    assert_eq!(h.usdc_balance(&h.token), escrow);
}

#[test]
fn inv_08_accepted_commitment_never_changes() {
    let mut h = H::new();
    let a = h.hire(10_0000000, P);
    let c0 = h.v.get_agreement(&a.id).c_agreed;
    // A second accept with another commitment is refused.
    let other = commit(&h.e, 10_0000000, &h.rng.scalar());
    assert!(h.v.try_accept_agreement(&a.id, &other).is_err());
    h.open(P);
    h.fund(P, core::slice::from_ref(&a));
    h.settle(P, &a);
    let emp = h.employer.clone();
    h.v.end_agreement(&emp, &a.id, &202702);
    h.open(202701);
    assert_eq!(h.v.get_agreement(&a.id).c_agreed, c0);
    assert_eq!(h.item(P, a.id).c_agreed, c0);
    assert_eq!(h.item(202701, a.id).c_agreed, c0);
}

#[test]
fn inv_09_runs_are_consecutive_months() {
    let h = H::new();
    h.open(202611);
    let pay_by = T0 + DAY;
    for p in [202611, 202613, 202701, 202702, 202612 + 100] {
        assert!(h.v.try_open_run(&p, &pay_by).is_err(), "{p}");
    }
    h.open(202612);
    h.open(202701);
    assert!(h.v.try_open_run(&202703, &pay_by).is_err());
    h.open(202702);
    let opened: StdVec<u32> = [202611, 202612, 202701, 202702]
        .iter()
        .filter(|p| h.v.try_get_run(p).is_ok())
        .copied()
        .collect();
    assert_eq!(opened.len(), 4);
}

#[test]
fn inv_10_no_salary_or_secret_in_events() {
    let mut h = H::new();
    // Distinctive salaries, so a match is not a coincidence. Two workers, so
    // the public total differs from each salary.
    let sal = [4_321_987_6540u128, 1_234_567_8900u128];
    let mut seen: StdVec<StdVec<u8>> = StdVec::new();
    let w0 = h.worker();
    let w1 = h.worker();
    let a = h.offer(&w0, sal[0], P);
    seen.extend(h.vault_events_xdr());
    let b = h.offer(&w1, sal[1], P);
    seen.extend(h.vault_events_xdr());
    h.v.accept_agreement(&a.id, &a.c);
    seen.extend(h.vault_events_xdr());
    h.v.accept_agreement(&b.id, &b.c);
    seen.extend(h.vault_events_xdr());
    h.open(P);
    seen.extend(h.vault_events_xdr());
    h.fund(P, &[a.clone(), b.clone()]);
    seen.extend(h.vault_events_xdr());
    h.settle(P, &a);
    seen.extend(h.vault_events_xdr());
    h.settle(P, &b);
    seen.extend(h.vault_events_xdr());
    assert!(seen.len() >= 8, "events captured: {}", seen.len());

    let contains = |hay: &[u8], needle: &[u8]| hay.windows(needle.len()).any(|w| w == needle);
    for ev in &seen {
        for (s, t) in sal.iter().zip([&a, &b]) {
            // i128/u128/u64 encodings of the salary (XDR is big-endian).
            assert!(!contains(ev, &(*s as u64).to_be_bytes()), "salary in event");
            assert!(!contains(ev, &s.to_be_bytes()), "salary in event");
            assert!(!contains(ev, &t.r_a), "blinding in event");
        }
    }
}
