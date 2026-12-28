//! Join requests and several offers at once.
use super::*;

const P: u32 = 202612;

fn invite(h: &mut H) -> BytesN<32> {
    b32(&h.e, &h.rng.scalar())
}

#[test]
fn join_records_and_ignores_repeats() {
    let mut h = H::new();
    let id = invite(&mut h);
    let w = h.worker();
    h.v.request_join(&w, &id);
    h.v.request_join(&w, &id);
    assert_eq!(h.v.get_joins(&id).len(), 1);
    assert_eq!(h.v.get_joins(&id).get(0).unwrap(), w);
    // It gives no rights: nobody is on payroll until an offer is accepted.
    assert_eq!(h.v.live_agreements().len(), 0);
}

#[test]
fn join_needs_the_worker_and_a_registered_account() {
    let mut h = H::new();
    let id = invite(&mut h);
    let w = h.worker();
    h.e.set_auths(&[]);
    assert!(h.v.try_request_join(&w, &id).is_err());
    h.e.mock_all_auths();
    let unregistered = Address::generate(&h.e);
    assert_eq!(
        h.v.try_request_join(&unregistered, &id),
        Err(Ok(Error::WorkerNotRegistered))
    );
    let emp = h.employer.clone();
    assert_eq!(h.v.try_request_join(&emp, &id), Err(Ok(Error::NotWorker)));
    let vault = h.vault.clone();
    assert_eq!(h.v.try_request_join(&vault, &id), Err(Ok(Error::NotWorker)));
}

#[test]
fn join_spam_and_copied_invites_are_capped() {
    let mut h = H::new();
    let id = invite(&mut h);
    for _ in 0..MAX_JOINS {
        let w = h.worker();
        h.v.request_join(&w, &id);
    }
    let late = h.worker();
    assert_eq!(h.v.try_request_join(&late, &id), Err(Ok(Error::JoinFull)));
    // A new invite id has its own room.
    let id2 = invite(&mut h);
    h.v.request_join(&late, &id2);
    assert_eq!(h.v.get_joins(&id2).len(), 1);
}

#[test]
fn join_requests_expire() {
    let mut h = H::new();
    let id = invite(&mut h);
    let w = h.worker();
    h.v.request_join(&w, &id);
    let seq = h.e.ledger().sequence();
    h.e.ledger().set_sequence_number(seq + 8 * 17_280);
    assert_eq!(h.v.get_joins(&id).len(), 0);
}

#[test]
fn offer_agreements_makes_each_offer_or_none() {
    let mut h = H::new();
    let mut offers = soroban_sdk::Vec::new(&h.e);
    let mut ws = StdVec::new();
    for i in 0..3u128 {
        let w = h.worker();
        let r_a = h.rng.scalar();
        let c = commit(&h.e, 100 + i, &r_a);
        let sealed = h.sealed();
        offers.push_back(Offer {
            worker: w.clone(),
            c_agreed: c,
            sealed,
            start_period: P,
        });
        ws.push(w);
    }
    let ids = h.v.offer_agreements(&offers);
    assert_eq!(ids.len(), 3);
    for (i, id) in ids.iter().enumerate() {
        let a = h.v.get_agreement(&id);
        assert_eq!(a.worker, ws[i]);
        assert_eq!(a.status, AgreementStatus::Offered);
    }
    // One bad offer: none is made.
    let mut bad = offers.clone();
    let emp = h.employer.clone();
    let mut o = bad.get(1).unwrap();
    o.worker = emp;
    bad.set(1, o);
    assert_eq!(h.v.try_offer_agreements(&bad), Err(Ok(Error::NotWorker)));
    assert_eq!(h.v.live_agreements().len(), 3);
    // Empty list.
    assert_eq!(
        h.v.try_offer_agreements(&soroban_sdk::Vec::new(&h.e)),
        Err(Ok(Error::InvalidOfferList))
    );
    // Employer only.
    h.e.set_auths(&[]);
    assert!(h.v.try_offer_agreements(&offers).is_err());
}

#[test]
fn offer_agreements_respects_the_limit() {
    let mut h = H::new();
    let mut offers = soroban_sdk::Vec::new(&h.e);
    for _ in 0..MAX_ACTIVE {
        let w = h.worker();
        let r_a = h.rng.scalar();
        let c = commit(&h.e, 5, &r_a);
        let sealed = h.sealed();
        offers.push_back(Offer {
            worker: w,
            c_agreed: c,
            sealed,
            start_period: P,
        });
    }
    assert_eq!(h.v.offer_agreements(&offers).len(), MAX_ACTIVE);
    let w = h.worker();
    let t = h.rng.scalar();
    let c = commit(&h.e, 5, &t);
    let s = h.sealed();
    let mut one = soroban_sdk::Vec::new(&h.e);
    one.push_back(Offer {
        worker: w,
        c_agreed: c,
        sealed: s,
        start_period: P,
    });
    assert_eq!(
        h.v.try_offer_agreements(&one),
        Err(Ok(Error::TooManyAgreements))
    );
}
