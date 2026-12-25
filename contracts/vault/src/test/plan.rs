//! Payday plans: sign, upload, check, arm, pay; the vault-wide lock; every
//! attack from the spike report. The stub verifier runs in bind mode where a
//! test depends on the chain: a payment is valid only for the balance it was
//! prepared from and the worker it pays.
use super::*;
use soroban_sdk::testutils::storage::Persistent as _;

const P: u32 = 202612;
const P2: u32 = 202701;

fn team(h: &mut H, n: usize, start: u32) -> StdVec<Terms> {
    (0..n)
        .map(|i| h.hire(1_000_0000000 + i as u128 * 10_0000000, start))
        .collect()
}

/// A funded run for `P` with `n` workers, bind mode on.
fn funded(n: usize) -> (H, StdVec<Terms>) {
    let mut h = H::new();
    h.stub().set_bind(&true);
    let ts = team(&mut h, n, P);
    h.open(P);
    h.fund(P, &ts);
    (h, ts)
}

fn payday(h: &H) {
    let pay_by = h.v.get_run(&P).pay_by;
    h.set_time(pay_by);
}

fn pay_all(h: &H) {
    while h.v.try_get_plan().is_ok() {
        h.v.pay_plan(&3);
    }
}

#[test]
fn plan_full_flow_paid_by_anyone_on_payday() {
    let (mut h, ts) = funded(5);
    let plan = h.chain(&ts, |t| t.v);
    h.arm(P, &plan);
    let p = h.v.get_plan();
    assert!(p.armed_at > 0);
    assert_eq!((p.checked, p.paid), (5, 0));
    assert_eq!(h.v.try_pay_plan(&3), Err(Ok(Error::BeforePayday)));
    payday(&h);
    // Nobody signs: no authorization is needed to pay.
    h.e.set_auths(&[]);
    assert_eq!(h.v.pay_plan(&3), 3);
    assert_eq!(h.v.pay_plan(&3), 5);
    h.e.mock_all_auths();
    assert_eq!(h.status(P), RunStatus::Settled);
    for t in &ts {
        assert_eq!(h.item(P, t.id).status, ItemStatus::Settled);
    }
    assert_eq!(h.v.try_get_plan(), Err(Ok(Error::NoPlan)));
}

#[test]
fn plan_upload_check_and_pay_need_no_signature() {
    let (mut h, ts) = funded(2);
    let plan = h.chain(&ts, |t| t.v);
    h.sign(P, &plan);
    h.e.set_auths(&[]);
    h.v.upload_plan(&h.uploads(&plan, &[1, 0]));
    h.v.check_plan(&5);
    payday(&h);
    h.v.pay_plan(&5);
    h.e.mock_all_auths();
    assert_eq!(h.status(P), RunStatus::Settled);
}

#[test]
fn plan_sign_needs_employer() {
    let (mut h, ts) = funded(1);
    let plan = h.chain(&ts, |t| t.v);
    let (ids, hashes) = ids_hashes(&h.e, &plan);
    h.e.set_auths(&[]);
    assert!(h.v.try_sign_plan(&P, &ids, &hashes).is_err());
}

#[test]
fn plan_public_inputs_equal_the_tokens() {
    // Without bind mode the verifier accepts anything, so only the recorded
    // public inputs are compared: the vault's check must build exactly what
    // the token builds when it pays.
    for n in [1usize, 3, 7] {
        let mut h = H::new();
        let ts = team(&mut h, n, P);
        h.open(P);
        h.fund(P, &ts);
        let plan = h.chain(&ts, |t| t.v);
        let before = h.stub().transfer_pis().len();
        h.arm(P, &plan);
        payday(&h);
        pay_all(&h);
        let pis = h.stub().transfer_pis();
        assert_eq!(pis.len() - before, 2 * n as u32);
        for i in 0..n as u32 {
            assert_eq!(
                pis.get(before + i),
                pis.get(before + n as u32 + i),
                "payment {i} of {n}"
            );
        }
    }
}

#[test]
fn plan_wrong_order_cannot_be_checked() {
    let (mut h, ts) = funded(3);
    let plan = h.chain(&ts, |t| t.v);
    h.sign(P, &plan);
    h.v.upload_plan(&h.uploads(&plan, &[1, 2]));
    assert_eq!(h.v.try_check_plan(&3), Err(Ok(Error::PlanNotUploaded)));
    // Payments prepared in another order do not continue from each other.
    let (mut h2, ts2) = funded(3);
    let mut p2 = h2.chain(&ts2, |t| t.v);
    p2.swap(0, 1);
    h2.sign(P, &p2);
    h2.v.upload_plan(&h2.uploads(&p2, &[0, 1, 2]));
    assert_eq!(h2.v.try_check_plan(&3), Err(Ok(Error::PlanBadProof)));
}

#[test]
fn plan_signed_hashes_bind_uploads() {
    let (mut h, ts) = funded(3);
    let plan = h.chain(&ts, |t| t.v);
    h.sign(P, &plan);
    // Payment 1's data in slot 0.
    let mut bad = soroban_sdk::Vec::new(&h.e);
    bad.push_back(PlanUpload {
        index: 0,
        transfer_data: plan[1].data.clone(),
        delta: plan[1].delta.clone(),
    });
    assert_eq!(h.v.try_upload_plan(&bad), Err(Ok(Error::PlanHashMismatch)));
    // Right data, changed delta.
    let mut bad = soroban_sdk::Vec::new(&h.e);
    bad.push_back(PlanUpload {
        index: 0,
        transfer_data: plan[0].data.clone(),
        delta: plan[1].delta.clone(),
    });
    assert_eq!(h.v.try_upload_plan(&bad), Err(Ok(Error::PlanHashMismatch)));
    // Out of range.
    let mut bad = soroban_sdk::Vec::new(&h.e);
    bad.push_back(PlanUpload {
        index: 3,
        transfer_data: plan[0].data.clone(),
        delta: plan[0].delta.clone(),
    });
    assert_eq!(h.v.try_upload_plan(&bad), Err(Ok(Error::PlanHashMismatch)));
    // A bad item fails the whole batch: nothing stored.
    let mut mixed = h.uploads(&plan, &[0]);
    mixed.push_back(PlanUpload {
        index: 1,
        transfer_data: plan[2].data.clone(),
        delta: plan[2].delta.clone(),
    });
    assert!(h.v.try_upload_plan(&mixed).is_err());
    assert_eq!(h.v.get_plan().uploaded, 0);
}

#[test]
fn plan_repeated_and_mixed_batches() {
    let (mut h, ts) = funded(4);
    let plan = h.chain(&ts, |t| t.v);
    h.sign(P, &plan);
    h.v.upload_plan(&h.uploads(&plan, &[3, 1]));
    h.v.upload_plan(&h.uploads(&plan, &[1, 1, 0]));
    assert_eq!(h.v.get_plan().uploaded, 0b1011);
    assert_eq!(h.v.check_plan(&1), 1);
    // A failing batch changes nothing.
    assert_eq!(h.v.try_check_plan(&5), Err(Ok(Error::PlanNotUploaded)));
    assert_eq!(h.v.get_plan().checked, 1);
    h.v.upload_plan(&h.uploads(&plan, &[2, 3]));
    assert_eq!(h.v.check_plan(&5), 4);
}

#[test]
fn plan_check_stops_at_missing_upload() {
    let (mut h, ts) = funded(4);
    let plan = h.chain(&ts, |t| t.v);
    h.sign(P, &plan);
    h.v.upload_plan(&h.uploads(&plan, &[0, 1, 3]));
    assert_eq!(h.v.try_check_plan(&5), Err(Ok(Error::PlanNotUploaded)));
    assert_eq!(h.v.check_plan(&2), 2);
    h.v.upload_plan(&h.uploads(&plan, &[2, 3, 0]));
    assert_eq!(h.v.check_plan(&9), 4);
    assert!(h.v.get_plan().armed_at > 0);
}

#[test]
fn plan_bad_payment_in_the_middle_is_caught_and_discarded() {
    let (mut h, ts) = funded(3);
    let bad_id = ts[1].id;
    let plan = h.chain(&ts, |t| if t.id == bad_id { t.v - 1 } else { t.v });
    h.sign(P, &plan);
    h.v.upload_plan(&h.uploads(&plan, &[0, 1, 2]));
    assert_eq!(h.v.check_plan(&1), 1);
    assert_eq!(
        h.v.try_check_plan(&1),
        Err(Ok(Error::PaymentDoesNotMatchAgreement))
    );
    assert_eq!(h.v.try_pay_plan(&3), Err(Ok(Error::PlanNotArmed)));
    // The employer discards it and starts again: nothing is locked.
    let emp = h.employer.clone();
    h.v.discard_plan(&emp);
    let good = h.chain(&ts, |t| t.v);
    h.arm(P, &good);
    payday(&h);
    pay_all(&h);
    assert_eq!(h.status(P), RunStatus::Settled);
}

#[test]
fn plan_bad_proof_and_noncanonical_encoding_are_caught() {
    let (mut h, ts) = funded(2);
    let mut plan = h.chain(&ts, |t| t.v);
    // A proof made for another worker.
    let other = h.worker();
    let pvk = TokenClient::new(&h.e, &h.token)
        .confidential_balance(&other)
        .viewing_public_key;
    let d = TransferData::from_xdr(&h.e, &plan[1].data).unwrap();
    let mut proof = d.proof.slice(0..64);
    proof.append(&Bytes::from(pvk));
    let data = TransferData {
        payload: d.payload.clone(),
        proof,
    }
    .to_xdr(&h.e);
    let mut hb = data.clone();
    hb.extend_from_array(&plan[1].delta.to_array());
    plan[1].data = data;
    plan[1].hash = h.e.crypto().sha256(&hb).into();
    h.sign(P, &plan);
    h.v.upload_plan(&h.uploads(&plan, &[0, 1]));
    h.v.check_plan(&1);
    assert_eq!(h.v.try_check_plan(&1), Err(Ok(Error::PlanBadProof)));
    let emp = h.employer.clone();
    h.v.discard_plan(&emp);

    // A coordinate >= r: the token would refuse it, so the check must too.
    let mut plan = h.chain(&ts, |t| t.v);
    let d = TransferData::from_xdr(&h.e, &plan[0].data).unwrap();
    let mut payload = d.payload.clone();
    payload.v_tilde = BytesN::from_array(&h.e, &[0xff; 32]);
    let data = TransferData {
        payload,
        proof: d.proof,
    }
    .to_xdr(&h.e);
    let mut hb = data.clone();
    hb.extend_from_array(&plan[0].delta.to_array());
    plan[0].data = data;
    plan[0].hash = h.e.crypto().sha256(&hb).into();
    h.sign(P, &plan);
    h.v.upload_plan(&h.uploads(&plan, &[0, 1]));
    assert_eq!(h.v.try_check_plan(&1), Err(Ok(Error::PlanBadProof)));
}

#[test]
fn plan_must_cover_every_item_exactly_once() {
    let (mut h, ts) = funded(3);
    let plan = h.chain(&ts, |t| t.v);
    let (ids, hashes) = ids_hashes(&h.e, &plan);
    let cut = |v: &soroban_sdk::Vec<u32>, n: u32| v.slice(0..n);
    // Missing one.
    assert_eq!(
        h.v.try_sign_plan(&P, &cut(&ids, 2), &hashes.slice(0..2)),
        Err(Ok(Error::PlanNotComplete))
    );
    // Duplicate.
    let mut dup = ids.clone();
    dup.set(2, ids.get(0).unwrap());
    assert_eq!(
        h.v.try_sign_plan(&P, &dup, &hashes),
        Err(Ok(Error::PlanNotComplete))
    );
    // Not on the roster.
    let mut other = ids.clone();
    other.set(2, 999);
    assert_eq!(
        h.v.try_sign_plan(&P, &other, &hashes),
        Err(Ok(Error::PlanNotComplete))
    );
    // Lengths differ.
    assert_eq!(
        h.v.try_sign_plan(&P, &ids, &hashes.slice(0..2)),
        Err(Ok(Error::PlanNotComplete))
    );
}

#[test]
fn plan_only_for_a_clean_funded_run() {
    // Open, not funded.
    let mut h = H::new();
    let ts = team(&mut h, 2, P);
    h.open(P);
    let plan = h.chain(&ts, |t| t.v);
    let (ids, hashes) = ids_hashes(&h.e, &plan);
    assert_eq!(
        h.v.try_sign_plan(&P, &ids, &hashes),
        Err(Ok(Error::InvalidRunStatus))
    );
    // One item already paid.
    let (mut h, ts) = funded(2);
    h.stub().set_bind(&false);
    h.settle(P, &ts[0]);
    let plan = h.chain(&ts, |t| t.v);
    let (ids, hashes) = ids_hashes(&h.e, &plan);
    assert_eq!(
        h.v.try_sign_plan(&P, &ids, &hashes),
        Err(Ok(Error::PlanNotComplete))
    );
    // One item released.
    let (mut h, ts) = funded(2);
    h.v.release_item(&P, &ts[1].id);
    let plan = h.chain(&ts, |t| t.v);
    let (ids, hashes) = ids_hashes(&h.e, &plan);
    assert_eq!(
        h.v.try_sign_plan(&P, &ids, &hashes),
        Err(Ok(Error::PlanNotComplete))
    );
}

#[test]
fn plan_pay_by_edges() {
    let (mut h, ts) = funded(1);
    let pay_by = h.v.get_run(&P).pay_by;
    let plan = h.chain(&ts, |t| t.v);
    let (ids, hashes) = ids_hashes(&h.e, &plan);
    h.set_time(pay_by);
    assert_eq!(
        h.v.try_sign_plan(&P, &ids, &hashes),
        Err(Ok(Error::PayByInPast))
    );
    h.set_time(pay_by - 1);
    h.arm(P, &plan);
    assert_eq!(h.v.try_pay_plan(&1), Err(Ok(Error::BeforePayday)));
    h.set_time(pay_by);
    assert_eq!(h.v.pay_plan(&1), 1);

    // pay_by more than 90 days ahead: refused; exactly 90 days: allowed.
    let mut h = H::new();
    h.stub().set_bind(&true);
    let ts = team(&mut h, 1, P);
    let now = h.e.ledger().timestamp();
    h.v.open_run(&P, &(now + 90 * DAY + 1));
    h.fund(P, &ts);
    let plan = h.chain(&ts, |t| t.v);
    let (ids, hashes) = ids_hashes(&h.e, &plan);
    assert_eq!(
        h.v.try_sign_plan(&P, &ids, &hashes),
        Err(Ok(Error::PayByTooFar))
    );
    h.set_time(now + 1);
    h.v.sign_plan(&P, &ids, &hashes);
}

#[test]
fn plan_storage_outlives_pay_by() {
    let mut h = H::new();
    h.stub().set_bind(&true);
    let ts = team(&mut h, 2, P);
    let now = h.e.ledger().timestamp();
    h.v.open_run(&P, &(now + 80 * DAY));
    h.fund(P, &ts);
    let plan = h.chain(&ts, |t| t.v);
    h.arm(P, &plan);
    let ttl = |k: DataKey| {
        h.e.as_contract(&h.vault, || h.e.storage().persistent().get_ttl(&k))
    };
    // 80 days to pay_by plus a 7-day margin, even at 5 s per ledger.
    let need = (80 + 7) * 86_400 / 5;
    assert!(ttl(DataKey::Plan) >= need);
    assert!(ttl(DataKey::PlanPayment(0)) >= need);
    assert!(ttl(DataKey::Item(P, ts[0].id)) >= need);
    assert!(ttl(DataKey::Run(P)) >= need);
}

#[test]
fn plan_pays_after_storage_expires_and_is_restored() {
    // The token's entries (vault and worker accounts) live 30 days; payday is
    // 60 days out. The local host restores expired entries on access, as
    // Protocol 23 does in a transaction from any account.
    let mut h = H::new();
    h.stub().set_bind(&true);
    let ts = team(&mut h, 2, P);
    let now = h.e.ledger().timestamp();
    h.v.open_run(&P, &(now + 60 * DAY));
    h.fund(P, &ts);
    let plan = h.chain(&ts, |t| t.v);
    h.arm(P, &plan);
    let ledgers = (61 * DAY / 5) as u32;
    let seq = h.e.ledger().sequence();
    h.e.ledger().set_sequence_number(seq + ledgers);
    h.set_time(now + 61 * DAY);
    h.e.set_auths(&[]);
    pay_all(&h);
    h.e.mock_all_auths();
    assert_eq!(h.status(P), RunStatus::Settled);
}

#[test]
fn plan_armed_cannot_be_changed_or_discarded() {
    let (mut h, ts) = funded(2);
    let plan = h.chain(&ts, |t| t.v);
    h.arm(P, &plan);
    let emp = h.employer.clone();
    assert_eq!(h.v.try_discard_plan(&emp), Err(Ok(Error::PlanArmed)));
    assert_eq!(
        h.v.try_upload_plan(&h.uploads(&plan, &[0])),
        Err(Ok(Error::PlanArmed))
    );
    assert_eq!(h.v.try_check_plan(&1), Err(Ok(Error::PlanArmed)));
    let (ids, hashes) = ids_hashes(&h.e, &plan);
    assert_eq!(
        h.v.try_sign_plan(&P, &ids, &hashes),
        Err(Ok(Error::PlanActive))
    );
    // Even long after payday, nobody can discard it: it can only be paid.
    let stranger = Address::generate(&h.e);
    h.set_time(h.v.get_run(&P).pay_by + 365 * DAY);
    assert_eq!(h.v.try_discard_plan(&stranger), Err(Ok(Error::PlanArmed)));
    assert_eq!(h.v.try_discard_plan(&emp), Err(Ok(Error::PlanArmed)));
    pay_all(&h);
    assert_eq!(h.status(P), RunStatus::Settled);
}

#[test]
fn plan_unarmed_discard_rules() {
    let (mut h, ts) = funded(2);
    let plan = h.chain(&ts, |t| t.v);
    h.sign(P, &plan);
    let stranger = Address::generate(&h.e);
    assert_eq!(h.v.try_discard_plan(&stranger), Err(Ok(Error::NotEmployer)));
    let pay_by = h.v.get_run(&P).pay_by;
    h.set_time(pay_by);
    assert_eq!(h.v.try_discard_plan(&stranger), Err(Ok(Error::NotEmployer)));
    // After payday an unfinished plan cannot hold the vault: anyone may discard it.
    h.set_time(pay_by + 1);
    h.v.discard_plan(&stranger);
    // Then ordinary settle works again.
    h.stub().set_bind(&false);
    h.settle(P, &ts[0]);
    assert_eq!(h.item(P, ts[0].id).status, ItemStatus::Settled);
}

#[test]
fn plan_locks_every_balance_change_for_every_run() {
    // Two funded runs; the plan is on the first.
    let mut h = H::new();
    h.stub().set_bind(&true);
    let ts = team(&mut h, 2, P);
    h.open(P);
    h.fund(P, &ts);
    h.open(P2);
    h.fund(P2, &ts);
    let plan = h.chain(&ts, |t| t.v);
    h.sign(P, &plan);
    let (ids, hashes) = ids_hashes(&h.e, &plan);

    // No second plan, on either run.
    assert_eq!(
        h.v.try_sign_plan(&P2, &ids, &hashes),
        Err(Ok(Error::PlanActive))
    );
    // No settle or reclaim for any run.
    let (d, delta) = h.payment(&ts[0], ts[0].v);
    assert_eq!(
        h.v.try_settle(&P2, &ts[0].id, &d, &delta),
        Err(Ok(Error::PlanActive))
    );
    assert_eq!(
        h.v.try_settle(&P, &ts[0].id, &d, &delta),
        Err(Ok(Error::PlanActive))
    );
    h.set_time(h.v.get_run(&P2).pay_by + DELAY + 1);
    assert_eq!(
        h.v.try_reclaim_item(&P2, &ts[0].id, &d, &delta),
        Err(Ok(Error::PlanActive))
    );
    assert_eq!(
        h.v.try_reclaim_item(&P, &ts[0].id, &d, &delta),
        Err(Ok(Error::PlanActive))
    );
    // No release in the planned run; release elsewhere is allowed (it moves no money).
    assert_eq!(
        h.v.try_release_item(&P, &ts[0].id),
        Err(Ok(Error::PlanActive))
    );
    h.v.release_item(&P2, &ts[1].id);
    // No funding of any run.
    let mut h3 = H::new();
    h3.stub().set_bind(&true);
    let t3 = team(&mut h3, 1, P);
    h3.open(P);
    h3.fund(P, &t3);
    h3.v.open_run(&P2, &(h3.e.ledger().timestamp() + 30 * DAY));
    let p3 = h3.chain(&t3, |t| t.v);
    h3.sign(P, &p3);
    let (total, r) = h3.funding(&t3);
    assert_eq!(
        h3.v.try_fund_run(&P2, &total, &r),
        Err(Ok(Error::PlanActive))
    );
    h3.v.commit_funding(&P2, &total, &r);
    StellarAssetClient::new(&h3.e, &h3.usdc).mint(&h3.vault, &total);
    assert_eq!(h3.v.try_fund_from_balance(&P2), Err(Ok(Error::PlanActive)));
}

#[test]
fn plan_survives_stranger_deposits_and_refuses_stranger_merge() {
    let (mut h, ts) = funded(3);
    let stranger = Address::generate(&h.e);
    StellarAssetClient::new(&h.e, &h.usdc).mint(&stranger, &1_000_0000000);
    let t = TokenClient::new(&h.e, &h.token);
    // Before the plan.
    t.deposit(&stranger, &h.vault, &5_0000000);
    let plan = h.chain(&ts, |t| t.v);
    h.sign(P, &plan);
    // During the plan.
    t.deposit(&stranger, &h.vault, &7_0000000);
    let all: StdVec<usize> = (0..3).collect();
    h.v.upload_plan(&h.uploads(&plan, &all));
    h.v.check_plan(&2);
    t.deposit(&stranger, &h.vault, &1_0000000);
    h.v.check_plan(&2);
    // A stranger cannot merge the vault's account (that would move C_spend).
    h.e.set_auths(&[]);
    assert!(t.try_merge(&h.vault).is_err());
    h.e.mock_all_auths();
    payday(&h);
    h.v.pay_plan(&1);
    t.deposit(&stranger, &h.vault, &2_0000000);
    pay_all(&h);
    assert_eq!(h.status(P), RunStatus::Settled);
}

#[test]
fn plan_next_month_after_payday() {
    let mut h = H::new();
    h.stub().set_bind(&true);
    let ts = team(&mut h, 2, P);
    h.open(P);
    h.fund(P, &ts);
    let plan = h.chain(&ts, |t| t.v);
    h.arm(P, &plan);
    // The next run can open, but not be funded, while the plan exists.
    h.v.open_run(&P2, &(h.v.get_run(&P).pay_by + 30 * DAY));
    let (total, r) = h.funding(&ts);
    assert_eq!(
        h.v.try_fund_run(&P2, &total, &r),
        Err(Ok(Error::PlanActive))
    );
    payday(&h);
    pay_all(&h);
    h.v.fund_run(&P2, &total, &r);
    let plan2 = h.chain(&ts, |t| t.v);
    h.arm(P2, &plan2);
    h.set_time(h.v.get_run(&P2).pay_by);
    pay_all(&h);
    assert_eq!(h.status(P2), RunStatus::Settled);
}

#[test]
fn plan_vault_without_checks_cannot_sign() {
    let mut h = H::new();
    let e = &h.e;
    let vault = e.register(
        PayrollVault,
        (
            h.employer.clone(),
            String::from_str(e, "Old"),
            h.token.clone(),
            h.usdc.clone(),
            1u32,
            DELAY,
        ),
    );
    let v = PayrollVaultClient::new(e, &vault);
    let data = h.register_data();
    v.open_account(&data);
    let w = h.worker();
    let r_a = h.rng.scalar();
    let c = commit(&h.e, 10, &r_a);
    let s = h.sealed();
    let id = v.offer_agreement(&w, &c, &s, &P);
    v.accept_agreement(&id, &c);
    v.open_run(&P, &(h.e.ledger().timestamp() + DAY));
    v.fund_run(&P, &10, &b32(&h.e, &r_a));
    let mut ids = soroban_sdk::Vec::new(&h.e);
    ids.push_back(id);
    let mut hashes = soroban_sdk::Vec::new(&h.e);
    hashes.push_back(b32(&h.e, &[1; 32]));
    assert_eq!(
        v.try_sign_plan(&P, &ids, &hashes),
        Err(Ok(Error::ChecksNotSet))
    );
    // Checks can be set once.
    let f = b32(&h.e, &[0; 32]);
    assert_eq!(
        h.v.try_init_checks(&h.verifier, &h.auditor, &f),
        Err(Ok(Error::ChecksAlreadySet))
    );
}

fn topics_named(h: &H, name: &str) -> usize {
    use soroban_sdk::testutils::Events;
    let want = Symbol::new(&h.e, name);
    h.e.events()
        .all()
        .filter_by_contract(&h.vault)
        .events()
        .iter()
        .filter(|ev| {
            let soroban_sdk::xdr::ContractEventBody::V0(b) = &ev.body;
            let first: Result<Symbol, _> =
                soroban_sdk::TryFromVal::try_from_val(&h.e, &b.topics[0]);
            first.map(|s| s == want).unwrap_or(false)
        })
        .count()
}

#[test]
fn plan_events() {
    let (mut h, ts) = funded(2);
    let plan = h.chain(&ts, |t| t.v);
    h.sign(P, &plan);
    assert_eq!(topics_named(&h, "plan_signed"), 1);
    let all: StdVec<usize> = (0..2).collect();
    h.v.upload_plan(&h.uploads(&plan, &all));
    assert_eq!(topics_named(&h, "plan_uploaded"), 2);
    h.v.check_plan(&2);
    assert_eq!(topics_named(&h, "plan_armed"), 1);
    payday(&h);
    h.v.pay_plan(&3);
    assert_eq!(topics_named(&h, "plan_paid"), 1);
    assert_eq!(topics_named(&h, "item_settled"), 2);
}

// ---- discarded plan data -------------------------------------------------

/// A plan is uploaded, then discarded by the employer before pay_by.
fn discarded(n: usize) -> (H, StdVec<Terms>, StdVec<Prepared>) {
    let (mut h, ts) = funded(n);
    let plan = h.chain(&ts, |t| t.v);
    h.sign(P, &plan);
    let all: StdVec<usize> = (0..n).collect();
    h.v.upload_plan(&h.uploads(&plan, &all));
    let emp = h.employer.clone();
    h.v.discard_plan(&emp);
    (h, ts, plan)
}

#[test]
fn discarded_plan_data_cannot_be_settled_early_by_a_stranger() {
    let (h, _ts, plan) = discarded(2);
    // The uploaded payments are public. Without the employer, before pay_by: refused.
    h.e.set_auths(&[]);
    assert!(h
        .v
        .try_settle(&P, &plan[0].id, &plan[0].data, &plan[0].delta)
        .is_err());
    h.e.mock_all_auths();
    assert_eq!(h.v.get_run(&P).settled, 0);
}

#[test]
fn discarded_plan_data_the_employer_may_settle_before_pay_by() {
    let (h, _ts, plan) = discarded(2);
    let emp = h.employer.clone();
    h.v.mock_auths(&[soroban_sdk::testutils::MockAuth {
        address: &emp,
        invoke: &soroban_sdk::testutils::MockAuthInvoke {
            contract: &h.vault,
            fn_name: "settle",
            args: (P, plan[0].id, plan[0].data.clone(), plan[0].delta.clone()).into_val(&h.e),
            sub_invokes: &[],
        },
    }]);
    h.v.settle(&P, &plan[0].id, &plan[0].data, &plan[0].delta);
    assert_eq!(h.v.get_run(&P).settled, 1);
    assert!(h.v.plan_discarded(&P));
}

#[test]
fn discarded_plan_data_anyone_may_settle_from_pay_by() {
    let (h, ts, plan) = discarded(2);
    h.set_time(h.v.get_run(&P).pay_by);
    h.e.set_auths(&[]);
    h.v.settle(&P, &plan[0].id, &plan[0].data, &plan[0].delta);
    h.v.settle(&P, &plan[1].id, &plan[1].data, &plan[1].delta);
    h.e.mock_all_auths();
    assert_eq!(h.status(P), RunStatus::Settled);
    let _ = ts;
}

#[test]
fn new_plan_after_discard_while_a_stranger_tries_the_old_data() {
    let (mut h, ts, old) = discarded(3);
    let fresh = h.chain(&ts, |t| t.v);
    h.sign(P, &fresh);
    h.e.set_auths(&[]);
    // While the new plan exists every settle is refused (vault-wide lock) ...
    assert!(h
        .v
        .try_settle(&P, &old[0].id, &old[0].data, &old[0].delta)
        .is_err());
    h.e.mock_all_auths();
    let all: StdVec<usize> = (0..3).collect();
    h.v.upload_plan(&h.uploads(&fresh, &all));
    while h.v.get_plan().armed_at == 0 {
        h.v.check_plan(&3);
    }
    // ... and old payments are not plan payments.
    assert_eq!(
        h.v.try_upload_plan(&h.uploads(&old, &[0])),
        Err(Ok(Error::PlanArmed))
    );
    payday(&h);
    h.e.set_auths(&[]);
    assert!(h
        .v
        .try_settle(&P, &old[0].id, &old[0].data, &old[0].delta)
        .is_err());
    pay_all(&h);
    h.e.mock_all_auths();
    assert_eq!(h.status(P), RunStatus::Settled);
}

#[test]
fn discard_on_one_run_leaves_other_runs_open_to_anyone() {
    let mut h = H::new();
    h.stub().set_bind(&false);
    let ts = team(&mut h, 2, P);
    h.open(P);
    h.fund(P, &ts);
    let plan = h.chain(&ts, |t| t.v);
    h.sign(P, &plan);
    let emp = h.employer.clone();
    h.v.discard_plan(&emp);
    assert!(h.v.plan_discarded(&P));
    assert!(!h.v.plan_discarded(&P2));
    // Same run, stranger, before pay_by: refused. A run without a discarded plan: as today.
    h.v.open_run(&P2, &(h.e.ledger().timestamp() + 30 * DAY));
    h.fund(P2, &ts);
    let (d, delta) = h.payment(&ts[0], ts[0].v);
    h.e.set_auths(&[]);
    assert!(h.v.try_settle(&P, &ts[0].id, &d, &delta).is_err());
    h.v.settle(&P2, &ts[0].id, &d, &delta);
    h.e.mock_all_auths();
    assert_eq!(h.item(P2, ts[0].id).status, ItemStatus::Settled);
}

#[test]
fn discard_by_a_stranger_after_pay_by_then_anyone_settles() {
    let (mut h, ts) = funded(2);
    let plan = h.chain(&ts, |t| t.v);
    h.sign(P, &plan);
    let all: StdVec<usize> = (0..2).collect();
    h.v.upload_plan(&h.uploads(&plan, &all));
    h.set_time(h.v.get_run(&P).pay_by + 1);
    let stranger = Address::generate(&h.e);
    h.v.discard_plan(&stranger);
    h.e.set_auths(&[]);
    h.v.settle(&P, &plan[0].id, &plan[0].data, &plan[0].delta);
    h.e.mock_all_auths();
    assert_eq!(h.v.get_run(&P).settled, 1);
}
