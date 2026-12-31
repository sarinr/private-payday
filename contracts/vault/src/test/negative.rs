//! What the vault can't check: a hidden salary may be negative. These tests
//! show what a colluding worker makes possible, and that a prepared payday is
//! still safe (docs/ARCHITECTURE.md, "Negative salaries").
use super::*;
use stellar_contract_utils::crypto::grumpkin::Grumpkin;

const P: u32 = 202612;
const P2: u32 = 202701;

/// Hires a worker for `-v`: the commitment `-v*G + r_a*H`.
fn hire_negative(h: &mut H, v: u128, start: u32) -> Terms {
    let worker = h.worker();
    let r_a = h.rng.scalar();
    let c = Grumpkin::neg(&h.e, &commit(&h.e, v, &sub_q(&[0u8; 32], &r_a)));
    let sealed = h.sealed();
    let id = h.v.offer_agreement(&worker, &c, &sealed, &start);
    h.v.accept_agreement(&id, &c);
    Terms {
        id,
        worker,
        v,
        r_a,
        c,
    }
}

fn r_sum(h: &H, roster: &[&Terms]) -> BytesN<32> {
    let r = roster.iter().fold([0u8; 32], |a, t| add_q(&a, &t.r_a));
    b32(&h.e, &r)
}

#[test]
fn negative_salary_funds_a_month_with_less_than_is_owed() {
    let mut h = H::new();
    let honest = h.hire(100, P);
    let fake = hire_negative(&mut h, 99, P);
    h.open(P);
    h.v.fund_run(&P, &1, &r_sum(&h, &[&honest, &fake]));
    let run = h.v.get_run(&P);
    assert_eq!((run.status, run.total), (RunStatus::Funded, 1));
}

#[test]
fn negative_salary_lets_a_later_month_pay_out_an_earlier_months_money() {
    let mut h = H::new();
    let honest = [h.hire(100, P), h.hire(100, P)];
    h.open(P);
    h.fund(P, &honest);
    let taker = h.hire(200, P2);
    let fake = hire_negative(&mut h, 399, P2);
    h.open(P2);
    let r = r_sum(&h, &[&honest[0], &honest[1], &taker, &fake]);
    h.v.fund_run(&P2, &1, &r);
    // 201 came in. 200 leave for January's fake worker while December's 200 are unpaid.
    h.settle(P2, &taker);
    assert_eq!(h.item(P2, taker.id).status, ItemStatus::Settled);
    assert_eq!(h.v.get_run(&P).settled, 0);
    assert_eq!(h.v.get_run(&P).total + h.v.get_run(&P2).total, 201);
}

#[test]
fn negative_salary_can_never_be_in_an_armed_plan() {
    let mut h = H::new();
    h.stub().set_bind(&true);
    let honest = h.hire(100, P);
    let fake = hire_negative(&mut h, 99, P);
    h.open(P);
    h.v.fund_run(&P, &1, &r_sum(&h, &[&honest, &fake]));

    // Any amount the token can pay (0 or more) fails the match check.
    let roster = [honest.clone(), fake.clone()];
    for pays in [0u128, 99] {
        let plan = h.chain(&roster, |t| if t.id == fake.id { pays } else { t.v });
        h.sign(P, &plan);
        h.v.upload_plan(&h.uploads(&plan, &[0, 1]));
        assert_eq!(
            h.v.try_check_plan(&2),
            Err(Ok(Error::PaymentDoesNotMatchAgreement))
        );
        assert_eq!(h.v.get_plan().armed_at, 0);
        h.v.discard_plan(&h.employer);
    }

    // The commitment that would match has no valid proof: the token's circuit accepts only 0 to
    // 2^127 (packages/core/test/negative.test.ts runs that circuit).
    let mut plan = h.chain(&roster, |t| t.v);
    let r_t = h.rng.scalar();
    let c = Grumpkin::neg(&h.e, &commit(&h.e, 99, &sub_q(&[0u8; 32], &r_t)));
    let data = h.transfer_data(c);
    let delta = b32(&h.e, &sub_q(&r_t, &fake.r_a));
    let mut hashed = data.clone();
    hashed.extend_from_array(&delta.to_array());
    plan[1].hash = h.e.crypto().sha256(&hashed).into();
    (plan[1].data, plan[1].delta) = (data, delta);
    h.sign(P, &plan);
    h.v.upload_plan(&h.uploads(&plan, &[0, 1]));
    assert_eq!(h.v.try_check_plan(&2), Err(Ok(Error::PlanBadProof)));
    assert_eq!(h.v.get_plan().armed_at, 0);
}
