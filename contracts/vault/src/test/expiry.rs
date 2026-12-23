//! Settle and reclaim after the vault's and the token's storage entries have
//! expired and been restored.
//!
//! The local test host emulates Protocol 23 automatic restoration: when an
//! expired persistent entry is accessed it comes back with its value and the
//! minimum TTL (observed: `min_persistent_entry_ttl - 1` = 4095 ledgers). It
//! cannot show the archive itself, restoration fees, or a missing restore in a
//! transaction footprint.
use super::*;
use soroban_sdk::testutils::storage::{Instance as _, Persistent as _};

const P: u32 = 202612;
const DAY_LEDGERS: u32 = 17_280;
/// Longer than the 30-day lifetime the contracts set on write.
const PAST_EXPIRY: u32 = 31 * DAY_LEDGERS;

/// Moves time and ledger sequence forward together (5 s per ledger).
fn advance(h: &H, ledgers: u32) {
    let seq = h.e.ledger().sequence();
    let ts = h.e.ledger().timestamp();
    h.e.ledger().set_sequence_number(seq + ledgers);
    h.e.ledger().set_timestamp(ts + ledgers as u64 * 5);
}

fn ttl_vault(h: &H, key: &DataKey) -> u32 {
    h.e.as_contract(&h.vault, || h.e.storage().persistent().get_ttl(key))
}

fn ttl_vault_instance(h: &H) -> u32 {
    h.e.as_contract(&h.vault, || h.e.storage().instance().get_ttl())
}

#[test]
fn expiry_settle_after_vault_and_token_entries_expire() {
    let mut h = H::new();
    let a = h.hire(10_0000000, P);
    let b = h.hire(20_0000000, P);
    h.open(P);
    h.fund(P, &[a.clone(), b.clone()]);
    let run_before = h.v.get_run(&P);
    let items_before = h.v.get_items(&P);
    let vault_ct_before = h.ct_account(&h.vault);
    let escrow = h.usdc_balance(&h.token);

    advance(&h, PAST_EXPIRY);
    // Everything written 31 days ago was past its 30-day lifetime; the host
    // restored it on access with the minimum TTL.
    assert!(ttl_vault(&h, &DataKey::Run(P)) < 4_096);
    assert!(ttl_vault_instance(&h) < 4_096);

    // No state or funds lost.
    assert_eq!(h.v.get_run(&P), run_before);
    assert_eq!(h.v.get_items(&P), items_before);
    assert_eq!(h.ct_account(&h.vault), vault_ct_before);
    assert_eq!(h.usdc_balance(&h.token), escrow);

    // Settle still works, and its writes extend the entries again.
    h.settle(P, &a);
    assert_eq!(h.item(P, a.id).status, ItemStatus::Settled);
    assert!(ttl_vault(&h, &DataKey::Run(P)) > 29 * DAY_LEDGERS);
    assert!(ttl_vault(&h, &DataKey::Item(P, a.id)) > 29 * DAY_LEDGERS);
    let (_, receiving) = h.ct_account(&a.worker);
    assert_eq!(Some(receiving), h.item(P, a.id).c_transfer);

    // A second expiry, then the last settle closes the run.
    advance(&h, PAST_EXPIRY);
    h.settle(P, &b);
    let run = h.v.get_run(&P);
    assert_eq!(run.status, RunStatus::Settled);
    assert_eq!((run.settled, run.total), (2, run_before.total));
    assert_eq!(h.usdc_balance(&h.token), escrow);
}

#[test]
fn expiry_reclaim_after_vault_and_token_entries_expire() {
    let mut h = H::new();
    let a = h.hire(10_0000000, P);
    let b = h.hire(20_0000000, P);
    h.open(P);
    h.fund(P, &[a.clone(), b.clone()]);
    h.v.release_item(&P, &b.id);
    let employer_ct_before = h.ct_account(&h.employer);

    advance(&h, PAST_EXPIRY);
    assert_eq!(h.item(P, b.id).status, ItemStatus::Released);
    assert_eq!(h.ct_account(&h.employer), employer_ct_before);
    let (d, delta) = h.payment(&b, b.v);
    h.v.reclaim_item(&P, &b.id, &d, &delta);
    assert_eq!(h.item(P, b.id).status, ItemStatus::Reclaimed);
    let (_, receiving) = h.ct_account(&h.employer);
    assert_eq!(Some(receiving), h.item(P, b.id).c_transfer);

    // A pending item past pay_by + delay can also be reclaimed after expiry.
    advance(&h, PAST_EXPIRY);
    let (d, delta) = h.payment(&a, a.v);
    h.v.reclaim_item(&P, &a.id, &d, &delta);
    let run = h.v.get_run(&P);
    assert_eq!(run.status, RunStatus::ClosedIncomplete);
    assert_eq!((run.settled, run.reclaimed), (0, 2));
}

#[test]
fn expiry_agreements_and_offers_survive() {
    let mut h = H::new();
    let a = h.hire(10_0000000, P);
    let w = h.worker();
    let o = h.offer(&w, 30_0000000, P);
    let sealed = h.v.get_sealed_terms(&o.id);
    advance(&h, PAST_EXPIRY);
    assert_eq!(h.v.get_agreement(&a.id).c_agreed, a.c);
    assert_eq!(h.v.get_sealed_terms(&o.id), sealed);
    // The offer can still be accepted and joins the first run.
    h.v.accept_agreement(&o.id, &o.c);
    h.open(P);
    assert_eq!(h.v.get_run(&P).roster_len, 2);
}
