//! Property test for payday plans: random interleavings of every vault call
//! (and stranger deposits and merges) around plans, in bind mode. After each
//! step: an item leaves Pending at most once and never comes back, escrow
//! equals everything deposited, and the vault's spendable balance does not
//! move while a plan exists. At the end of each sequence, any armed plan is
//! paid in full by a stranger on payday.
//!
//! `PROP_SEEDS` and `PROP_STEPS` raise the effort.
use super::*;
use std::collections::BTreeMap;

const PS: [u32; 3] = [202612, 202701, 202702];

struct World {
    h: H,
    ts: StdVec<Terms>,
    deposited: i128,
    resolved: BTreeMap<(u32, u32), ItemStatus>,
    stranger: Address,
}

fn env_or(name: &str, d: usize) -> usize {
    std::env::var(name)
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(d)
}

impl World {
    fn new(seed: u64, n: usize) -> World {
        let mut h = H::with_seed(seed);
        h.stub().set_bind(&true);
        let ts: StdVec<Terms> = (0..n)
            .map(|i| h.hire(10_0000000 + i as u128, PS[0]))
            .collect();
        let stranger = Address::generate(&h.e);
        StellarAssetClient::new(&h.e, &h.usdc).mint(&stranger, &1_000_000_0000000);
        World {
            h,
            ts,
            deposited: 0,
            resolved: BTreeMap::new(),
            stranger,
        }
    }

    fn open_periods(&self) -> StdVec<u32> {
        PS.iter()
            .copied()
            .filter(|p| self.h.v.try_get_run(p).is_ok())
            .collect()
    }

    fn check(&mut self, ctx: &str) {
        // Items: once resolved, never changed.
        for p in self.open_periods() {
            if let Ok(items) = self.h.v.try_get_items(&p) {
                for it in items.unwrap().iter() {
                    let key = (p, it.agreement_id);
                    match self.resolved.get(&key) {
                        Some(s) => assert_eq!(
                            *s, it.status,
                            "{ctx}: item {key:?} changed after it was resolved"
                        ),
                        None => {
                            if it.status != ItemStatus::Pending {
                                self.resolved.insert(key, it.status);
                            }
                        }
                    }
                }
            }
        }
        // Escrow: the token holds exactly what was deposited; nothing left it.
        assert_eq!(
            self.h.usdc_balance(&self.h.token),
            self.deposited,
            "{ctx}: escrow"
        );
    }
}

fn step(w: &mut World, rng: &mut Rng, ctx: &str) {
    let h = &mut w.h;
    let p = PS[rng.below(3) as usize];
    let plan = h.v.try_get_plan().ok().map(|r| r.unwrap());
    let spend_before = h.ct_account(&h.vault).0;
    match rng.below(14) {
        0 => {
            let pay_by = h.e.ledger().timestamp() + 1 + rng.below(20 * DAY);
            let _ = h.v.try_open_run(&p, &pay_by);
        }
        1 => {
            let (total, r) = h.funding(&w.ts.clone());
            if h.v
                .try_fund_run(&p, &total, &r)
                .map(|x| x.is_ok())
                .unwrap_or(false)
            {
                w.deposited += total;
            }
        }
        2 => {
            let (total, r) = h.funding(&w.ts.clone());
            let _ = h.v.try_commit_funding(&p, &total, &r);
            StellarAssetClient::new(&h.e, &h.usdc).mint(&h.vault, &total);
            if h.v
                .try_fund_from_balance(&p)
                .map(|x| x.is_ok())
                .unwrap_or(false)
            {
                w.deposited += total;
            }
        }
        3 | 4 => {
            // Sign a plan (sometimes with a bad payment).
            let ts = w.ts.clone();
            let bad = rng.below(5) == 0;
            let chain = h.chain(&ts, |t| {
                if bad && t.id == ts[0].id {
                    t.v + 1
                } else {
                    t.v
                }
            });
            let (ids, hashes) = ids_hashes(&h.e, &chain);
            if h.v
                .try_sign_plan(&p, &ids, &hashes)
                .map(|x| x.is_ok())
                .unwrap_or(false)
            {
                let order: StdVec<usize> = (0..chain.len()).rev().collect();
                let _ = h.v.try_upload_plan(&h.uploads(&chain, &order));
            }
        }
        5 | 6 => {
            let _ = h.v.try_check_plan(&(1 + rng.below(3) as u32));
        }
        7 => {
            let _ = h.v.try_pay_plan(&(1 + rng.below(3) as u32));
        }
        8 => {
            let who = if rng.below(2) == 0 {
                h.employer.clone()
            } else {
                w.stranger.clone()
            };
            let _ = h.v.try_discard_plan(&who);
        }
        9 => {
            // Ordinary settle and reclaim, honest and not.
            let t = w.ts[rng.below(w.ts.len() as u64) as usize].clone();
            let (d, delta) = h.payment(&t, t.v);
            let _ = if rng.below(2) == 0 {
                h.v.try_settle(&p, &t.id, &d, &delta)
            } else {
                h.v.try_reclaim_item(&p, &t.id, &d, &delta)
            };
        }
        10 => {
            let t = w.ts[rng.below(w.ts.len() as u64) as usize].clone();
            let _ = h.v.try_release_item(&p, &t.id);
        }
        11 => {
            let amt = 1 + rng.below(1_000_0000) as i128;
            let t = TokenClient::new(&h.e, &h.token);
            if t.try_deposit(&w.stranger, &h.vault, &amt).is_ok() {
                w.deposited += amt;
            }
            h.e.set_auths(&[]);
            let _ = t.try_merge(&h.vault);
            h.e.mock_all_auths();
        }
        12 => {
            let t = h.e.ledger().timestamp() + rng.below(10 * DAY);
            h.set_time(t);
        }
        _ => {
            let _ = h.v.try_cancel_run(&p);
        }
    }
    // While a plan existed before and after the step, the spendable balance moved
    // only by the plan's own payments.
    let after = h.v.try_get_plan().ok().map(|r| r.unwrap());
    if let (Some(a), Some(b)) = (&plan, &after) {
        if a.paid == b.paid {
            assert_eq!(
                h.ct_account(&h.vault).0,
                spend_before,
                "{ctx}: spendable moved under a plan"
            );
        }
    }
    w.check(ctx);
}

#[test]
fn property_plans_keep_items_escrow_and_finish() {
    let seeds = env_or("PROP_SEEDS", 12);
    let steps = env_or("PROP_STEPS", 60);
    let mut armed_finished = 0;
    for seed in 1..=seeds as u64 {
        let n = 1 + (seed % 4) as usize;
        let mut w = World::new(seed, n);
        let mut rng = Rng::new(seed * 7919);
        // Make plans likely: open and fund the first month at the start.
        w.h.open(PS[0]);
        let ts = w.ts.clone();
        w.h.fund(PS[0], &ts);
        w.deposited += w.h.funding(&ts).0;
        for i in 0..steps {
            step(&mut w, &mut rng, &std::format!("seed {seed} step {i}"));
        }
        // An armed plan can always be finished by a stranger on payday.
        if let Ok(Ok(plan)) = w.h.v.try_get_plan() {
            if plan.armed_at != 0 {
                let t = w.h.e.ledger().timestamp().max(plan.pay_by);
                w.h.set_time(t);
                w.h.e.set_auths(&[]);
                while w.h.v.try_get_plan().is_ok() {
                    w.h.v.pay_plan(&3);
                }
                w.h.e.mock_all_auths();
                for id in plan.ids.iter() {
                    assert_eq!(
                        w.h.item(plan.period, id).status,
                        ItemStatus::Settled,
                        "seed {seed}"
                    );
                }
                armed_finished += 1;
            }
        }
        w.check(&std::format!("seed {seed} end"));
    }
    std::println!("armed plans finished by a stranger: {armed_finished} of {seeds} sequences");
}

#[test]
fn property_armed_plan_survives_every_interference() {
    // Arm first, then try everything; the plan must still pay in full.
    for seed in 1..=env_or("PROP_SEEDS", 12) as u64 {
        let mut w = World::new(seed, 3);
        w.h.open(PS[0]);
        let ts = w.ts.clone();
        w.h.fund(PS[0], &ts);
        w.deposited += w.h.funding(&ts).0;
        let chain = w.h.chain(&ts, |t| t.v);
        w.h.arm(PS[0], &chain);
        let mut rng = Rng::new(seed * 104_729);
        for i in 0..env_or("PROP_STEPS", 60) {
            step(
                &mut w,
                &mut rng,
                &std::format!("armed seed {seed} step {i}"),
            );
        }
        // The first plan may already be paid during the steps, and a later,
        // unarmed plan may exist: only an armed plan must be payable.
        let plan = w.h.v.try_get_plan();
        if let Ok(Ok(plan)) = plan.map(|r| r.ok().filter(|p| p.armed_at != 0).ok_or(())) {
            let t = w.h.e.ledger().timestamp().max(plan.pay_by);
            w.h.set_time(t);
            w.h.e.set_auths(&[]);
            while w.h.v.try_get_plan().is_ok() {
                w.h.v.pay_plan(&3);
            }
            w.h.e.mock_all_auths();
        }
        for t in &ts {
            assert_eq!(
                w.h.item(PS[0], t.id).status,
                ItemStatus::Settled,
                "seed {seed}"
            );
        }
        w.check(&std::format!("armed seed {seed} end"));
    }
}
