//! Property test: random sequences of every vault function, checked against an
//! independent model of the contract's rules. After every step the contract's
//! state must equal the model's, and INV-1 to INV-9 must hold.
//!
//! Seeds are fixed, so a failure is reproducible: the panic message names the
//! seed and step. `PROP_SEEDS` and `PROP_STEPS` raise the effort.
use super::*;
use crate::period;
use std::collections::BTreeMap;

#[derive(Clone)]
struct MAgreement {
    t: Terms,
    status: AgreementStatus,
    start: u32,
    last: u32,
}

#[derive(Clone)]
struct MRun {
    status: RunStatus,
    reopened: u32,
    pay_by: u64,
    roster: StdVec<u32>,
    items: BTreeMap<u32, ItemStatus>,
    total: i128,
}

#[derive(Default)]
struct Model {
    ags: BTreeMap<u32, MAgreement>,
    live: StdVec<u32>,
    last_opened: u32,
    runs: BTreeMap<u32, MRun>,
    escrow: i128,
}

impl Model {
    fn settled(&self, r: &MRun) -> u32 {
        r.items
            .values()
            .filter(|s| **s == ItemStatus::Settled)
            .count() as u32
    }
    fn reclaimed(&self, r: &MRun) -> u32 {
        r.items
            .values()
            .filter(|s| **s == ItemStatus::Reclaimed)
            .count() as u32
    }
    fn close_if_done(r: &mut MRun) {
        let s = r
            .items
            .values()
            .filter(|s| **s == ItemStatus::Settled)
            .count();
        let c = r
            .items
            .values()
            .filter(|s| **s == ItemStatus::Reclaimed)
            .count();
        if s + c == r.roster.len() {
            r.status = if c == 0 {
                RunStatus::Settled
            } else {
                RunStatus::ClosedIncomplete
            };
        }
    }
}

const P0: u32 = 202612;

fn advance(p: u32, k: u32) -> u32 {
    (0..k).fold(p, |p, _| period::next(p))
}

fn pick<T: Copy>(rng: &mut Rng, xs: &[T]) -> Option<T> {
    if xs.is_empty() {
        None
    } else {
        Some(xs[rng.below(xs.len() as u64) as usize])
    }
}

fn run_sequence(seed: u64, steps: usize, hits: &mut [u32; 12]) {
    let mut h = H::with_seed(seed);
    let mut m = Model::default();
    let mut rng = Rng::new(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1);

    for step in 0..steps {
        let ctx = std::format!("seed {seed} step {step}");
        // Weighted: more funding and item operations than housekeeping.
        let op = [0, 0, 1, 2, 3, 4, 5, 6, 7, 7, 8, 8, 8, 9, 10, 11][rng.below(16) as usize];
        let now = h.e.ledger().timestamp();
        match op {
            // Offer, maybe accept.
            0 => {
                let w = h.worker();
                let v = (1 + rng.below(1_000_000)) as u128 * 10;
                let base = if m.last_opened == 0 {
                    P0
                } else {
                    m.last_opened
                };
                let start = advance(base, rng.below(4) as u32);
                let r_a = h.rng.scalar();
                let c = commit(&h.e, v, &r_a);
                let sealed = h.sealed();
                let res = h.v.try_offer_agreement(&w, &c, &sealed, &start);
                let ok = start > m.last_opened && (m.live.len() as u32) < MAX_ACTIVE;
                assert_eq!(res.is_ok(), ok, "{ctx}: offer");
                if let Ok(Ok(id)) = res {
                    hits[0] += 1;
                    let t = Terms {
                        id,
                        worker: w,
                        v,
                        r_a,
                        c,
                    };
                    let mut status = AgreementStatus::Offered;
                    if rng.below(10) < 7 {
                        h.v.accept_agreement(&id, &t.c);
                        status = AgreementStatus::Active;
                        hits[1] += 1;
                    }
                    m.ags.insert(
                        id,
                        MAgreement {
                            t,
                            status,
                            start,
                            last: 0,
                        },
                    );
                    m.live.push(id);
                }
            }
            // Accept (sometimes with a wrong commitment).
            1 => {
                let offered: StdVec<u32> = m
                    .ags
                    .iter()
                    .filter(|(_, a)| a.status == AgreementStatus::Offered)
                    .map(|(k, _)| *k)
                    .collect();
                if let Some(id) = pick(&mut rng, &offered) {
                    let a = m.ags[&id].clone();
                    let honest = rng.below(5) != 0;
                    let c = if honest {
                        a.t.c.clone()
                    } else {
                        commit(&h.e, a.t.v + 10, &a.t.r_a)
                    };
                    let res = h.v.try_accept_agreement(&id, &c);
                    let ok = honest && a.start > m.last_opened;
                    assert_eq!(res.is_ok(), ok, "{ctx}: accept");
                    if ok {
                        hits[1] += 1;
                        m.ags.get_mut(&id).unwrap().status = AgreementStatus::Active;
                    }
                }
            }
            // Decline or withdraw.
            2 | 3 => {
                let offered: StdVec<u32> = m
                    .ags
                    .iter()
                    .filter(|(_, a)| a.status == AgreementStatus::Offered)
                    .map(|(k, _)| *k)
                    .collect();
                if let Some(id) = pick(&mut rng, &offered) {
                    if op == 2 {
                        h.v.decline_agreement(&id);
                        m.ags.get_mut(&id).unwrap().status = AgreementStatus::Declined;
                    } else {
                        h.v.withdraw_offer(&id);
                        m.ags.get_mut(&id).unwrap().status = AgreementStatus::Withdrawn;
                    }
                    m.live.retain(|x| *x != id);
                    hits[op as usize] += 1;
                }
            }
            // End an active agreement.
            4 => {
                let active: StdVec<u32> = m
                    .ags
                    .iter()
                    .filter(|(_, a)| a.status == AgreementStatus::Active)
                    .map(|(k, _)| *k)
                    .collect();
                if let Some(id) = pick(&mut rng, &active) {
                    let a = m.ags[&id].clone();
                    let by_worker = rng.below(2) == 0;
                    let caller = if by_worker {
                        a.t.worker.clone()
                    } else {
                        h.employer.clone()
                    };
                    let anchor = if m.last_opened == 0 {
                        a.start
                    } else {
                        m.last_opened
                    };
                    let lp = if rng.below(4) == 0 {
                        period::prev(anchor)
                    } else {
                        advance(anchor, rng.below(4) as u32)
                    };
                    let res = h.v.try_end_agreement(&caller, &id, &lp);
                    let lo = m.last_opened;
                    let min = if by_worker {
                        lo
                    } else {
                        a.start
                            .max(if lo == 0 { a.start } else { period::next(lo) })
                    };
                    let ok = !(a.last != 0 && lp > a.last) && lp >= min;
                    assert_eq!(
                        res.is_ok(),
                        ok,
                        "{ctx}: end {lp} by_worker={by_worker} min={min}"
                    );
                    if ok {
                        hits[4] += 1;
                        let ma = m.ags.get_mut(&id).unwrap();
                        ma.last = lp;
                        if lp < ma.start {
                            ma.status = AgreementStatus::Ended;
                            m.live.retain(|x| *x != id);
                        }
                    }
                }
            }
            // Open the next run (sometimes a wrong period).
            5 => {
                // The first run must start at the earliest active agreement, if any.
                let first = m
                    .live
                    .iter()
                    .filter(|id| m.ags[*id].status == AgreementStatus::Active)
                    .map(|id| m.ags[id].start)
                    .min();
                let right = match (m.last_opened, first) {
                    (0, Some(f)) => f,
                    (0, None) => advance(P0, rng.below(3) as u32),
                    (lo, _) => period::next(lo),
                };
                let p = if rng.below(6) == 0 {
                    period::next(right)
                } else {
                    right
                };
                let pay_by = now + 7 * DAY;
                let res = h.v.try_open_run(&p, &pay_by);
                let ok = match (m.last_opened, first) {
                    (0, Some(f)) => p == f,
                    (0, None) => true,
                    (lo, _) => p == period::next(lo),
                };
                assert_eq!(
                    res.is_ok(),
                    ok,
                    "{ctx}: open {p} first={first:?} lo={} res={res:?}",
                    m.last_opened
                );
                if ok {
                    hits[5] += 1;
                    let mut roster = StdVec::new();
                    let mut kept = StdVec::new();
                    for id in m.live.clone() {
                        let a = m.ags.get_mut(&id).unwrap();
                        if a.status == AgreementStatus::Active && a.last != 0 && a.last < p {
                            a.status = AgreementStatus::Ended;
                            continue;
                        }
                        kept.push(id);
                        if a.status == AgreementStatus::Active && a.start <= p {
                            roster.push(id);
                        }
                    }
                    m.live = kept;
                    m.last_opened = p;
                    let items = roster.iter().map(|id| (*id, ItemStatus::Pending)).collect();
                    let status = if roster.is_empty() {
                        RunStatus::Settled
                    } else {
                        RunStatus::Open
                    };
                    let reopened = m.runs.get(&p).map_or(0, |r| r.reopened + 1);
                    m.runs.insert(
                        p,
                        MRun {
                            status,
                            reopened,
                            pay_by,
                            roster,
                            items,
                            total: 0,
                        },
                    );
                }
            }
            // Cancel the latest run.
            6 => {
                if m.last_opened != 0 {
                    let p = m.last_opened;
                    let res = h.v.try_cancel_run(&p);
                    let ok = m.runs[&p].status == RunStatus::Open && now <= m.runs[&p].pay_by;
                    assert_eq!(res.is_ok(), ok, "{ctx}: cancel {p}");
                    if ok {
                        hits[6] += 1;
                        let r = m.runs.get_mut(&p).unwrap();
                        r.status = RunStatus::Cancelled;
                        // Items are deleted; roster_len stays as history.
                        r.items.clear();
                        let prev = period::prev(p);
                        m.last_opened = match m.runs.get(&prev) {
                            Some(r) if r.status != RunStatus::Cancelled => prev,
                            _ => 0,
                        };
                    }
                }
            }
            // Fund an open run (sometimes with a wrong total).
            7 => {
                let open: StdVec<u32> = m
                    .runs
                    .iter()
                    .filter(|(_, r)| r.status == RunStatus::Open)
                    .map(|(k, _)| *k)
                    .collect();
                if let Some(p) = pick(&mut rng, &open) {
                    let roster: StdVec<Terms> = m.runs[&p]
                        .roster
                        .iter()
                        .map(|id| m.ags[id].t.clone())
                        .collect();
                    let (total, r) = h.funding(&roster);
                    let honest = rng.below(5) != 0;
                    let t = if honest { total } else { total + 10 };
                    let res = h.v.try_fund_run(&p, &t, &r);
                    assert_eq!(res.is_ok(), honest, "{ctx}: fund {p}");
                    if honest {
                        hits[7] += 1;
                        let mr = m.runs.get_mut(&p).unwrap();
                        mr.status = RunStatus::Funded;
                        mr.total = total;
                        m.escrow += total;
                    }
                }
            }
            // Settle, release or reclaim an item of a funded run.
            8..=10 => {
                let funded: StdVec<u32> = m
                    .runs
                    .iter()
                    .filter(|(_, r)| r.status == RunStatus::Funded)
                    .map(|(k, _)| *k)
                    .collect();
                if let Some(p) = pick(&mut rng, &funded) {
                    let ids = m.runs[&p].roster.clone();
                    let id = pick(&mut rng, &ids).unwrap();
                    let st = m.runs[&p].items[&id];
                    let t = m.ags[&id].t.clone();
                    let before_run = h.v.get_run(&p);
                    let before_item = h.item(p, id);
                    let exact = rng.below(5) != 0;
                    let amount = if exact { t.v } else { t.v - 1 };
                    let (d, delta) = h.payment(&t, amount);
                    let (res_ok, ok, new) = match op {
                        8 => {
                            let ok = st == ItemStatus::Pending && exact;
                            (
                                h.v.try_settle(&p, &id, &d, &delta).is_ok(),
                                ok,
                                ItemStatus::Settled,
                            )
                        }
                        9 => {
                            let ok = st == ItemStatus::Pending;
                            (
                                h.v.try_release_item(&p, &id).is_ok(),
                                ok,
                                ItemStatus::Released,
                            )
                        }
                        _ => {
                            let late = now > m.runs[&p].pay_by + DELAY;
                            let ok = exact
                                && (st == ItemStatus::Released
                                    || (st == ItemStatus::Pending && late));
                            (
                                h.v.try_reclaim_item(&p, &id, &d, &delta).is_ok(),
                                ok,
                                ItemStatus::Reclaimed,
                            )
                        }
                    };
                    assert_eq!(
                        res_ok, ok,
                        "{ctx}: item op {op} on {p}/{id} from {st:?} exact={exact}"
                    );
                    if ok {
                        hits[op as usize] += 1;
                        let r = m.runs.get_mut(&p).unwrap();
                        r.items.insert(id, new);
                        Model::close_if_done(r);
                    } else {
                        // A failed call changes nothing (INV-1, INV-6).
                        assert_eq!(h.v.get_run(&p), before_run, "{ctx}");
                        assert_eq!(h.item(p, id), before_item, "{ctx}");
                    }
                }
            }
            // Time passes.
            _ => {
                h.set_time(now + rng.below(40) * DAY);
            }
        }
        check(&h, &m, &ctx);
    }
}

fn check(h: &H, m: &Model, ctx: &str) {
    // Agreements match the model; accepted commitments never change (INV-8).
    for (id, a) in &m.ags {
        let c = h.v.get_agreement(id);
        assert_eq!(c.status, a.status, "{ctx}: agreement {id} status");
        assert_eq!(c.last_period, a.last, "{ctx}: agreement {id} last_period");
        assert_eq!(c.c_agreed, a.t.c, "{ctx}: INV-8 agreement {id}");
    }
    let mut live: StdVec<u32> = h.v.live_agreements().iter().collect();
    live.sort();
    let mut want = m.live.clone();
    want.sort();
    assert_eq!(live, want, "{ctx}: live set");

    // INV-9: the next period is the month after the last opened one.
    let np = h.v.next_period();
    assert_eq!(
        np,
        if m.last_opened == 0 {
            0
        } else {
            period::next(m.last_opened)
        },
        "{ctx}: INV-9"
    );

    for (p, r) in &m.runs {
        let c = h.v.get_run(p);
        assert_eq!(c.status, r.status, "{ctx}: run {p} status");
        assert_eq!(
            c.roster_len as usize,
            r.roster.len(),
            "{ctx}: run {p} roster_len"
        );
        assert_eq!(c.settled, m.settled(r), "{ctx}: run {p} settled");
        assert_eq!(c.reclaimed, m.reclaimed(r), "{ctx}: run {p} reclaimed");
        assert_eq!(c.reopened, r.reopened, "{ctx}: run {p} reopened");
        if r.status == RunStatus::Cancelled {
            continue;
        }
        let items = h.v.get_items(p);
        // INV-4: the roster is exactly the model's.
        let ids: StdVec<u32> = items.iter().map(|i| i.agreement_id).collect();
        assert_eq!(ids, r.roster, "{ctx}: INV-4 run {p}");
        for it in items.iter() {
            assert_eq!(
                it.status, r.items[&it.agreement_id],
                "{ctx}: item {p}/{}",
                it.agreement_id
            );
            // INV-1/INV-2: a resolved item stores a transfer that matches the agreement.
            if matches!(it.status, ItemStatus::Settled | ItemStatus::Reclaimed) {
                let d = Scalar::mod_q(it.delta.as_ref().unwrap()).unwrap();
                assert!(
                    curve::payment_matches(&h.e, &it.c_agreed, it.c_transfer.as_ref().unwrap(), &d),
                    "{ctx}: INV-2 {p}/{}",
                    it.agreement_id
                );
            }
        }
        // INV-3: Settled iff every item is settled.
        let all_settled = items.iter().all(|i| i.status == ItemStatus::Settled);
        assert_eq!(
            c.status == RunStatus::Settled,
            all_settled,
            "{ctx}: INV-3 run {p}"
        );
        // INV-5: a funded run holds exactly the sum of its agreed amounts.
        if matches!(
            c.status,
            RunStatus::Funded | RunStatus::Settled | RunStatus::ClosedIncomplete
        ) && !r.roster.is_empty()
        {
            let sum: i128 = r.roster.iter().map(|id| m.ags[id].t.v as i128).sum();
            assert_eq!(c.total, sum, "{ctx}: INV-5 run {p}");
        }
    }
    // INV-7: the escrow held by the token only grows by funding.
    assert_eq!(h.usdc_balance(&h.token), m.escrow, "{ctx}: INV-7 escrow");
    assert_eq!(
        h.usdc_balance(&h.vault),
        0,
        "{ctx}: INV-7 vault holds no plain USDC"
    );
}

fn env_or(name: &str, default: usize) -> usize {
    std::env::var(name)
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(default)
}

#[test]
fn property_random_sequences_keep_invariants() {
    let seeds = env_or("PROP_SEEDS", 24);
    let steps = env_or("PROP_STEPS", 80);
    let mut hits = [0u32; 12];
    for seed in 1..=seeds as u64 {
        run_sequence(seed, steps, &mut hits);
    }
    std::println!("successful calls by op (offer, accept, decline, withdraw, end, open, cancel, fund, settle, release, reclaim): {:?}", &hits[..11]);
    // Every function must have succeeded several times, or the test proves little.
    for (op, n) in hits[..11].iter().enumerate() {
        assert!(*n >= 3, "op {op} succeeded only {n} times");
    }
}
