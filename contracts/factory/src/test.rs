//! Factory tests. They deploy the vault from its compiled wasm, so build it
//! first: `sh scripts/build-contracts.sh` (see scripts/test-contracts.sh).
extern crate std;

use super::*;
use confidential_usdc::ConfidentialUsdc;
use payday_vault::{PayrollVaultClient, RunStatus, SealedTerms, TokenClient, Q};
use soroban_sdk::{
    contract, contractimpl,
    testutils::{Address as _, Events, Ledger},
    token::StellarAssetClient,
    Event, Executable, IntoVal, Symbol, Val,
};
use std::println;
use stellar_confidential::{RegisterData, RegisterPayload, TransferData, TransferPayload};

const VAULT_WASM: &[u8] = include_bytes!("../../../target/wasm32v1-none/release/payday_vault.wasm");
const AUDITOR_WASM: &[u8] = include_bytes!("../../testdata/confidential_auditor_example.wasm");

/// The Pedersen generator H.
fn h(e: &Env) -> BytesN<64> {
    BytesN::from_array(e, &hex64(
        "054aa86a73cb8a34525e5bbed6e43ba1198e860f5f3950268f71df4591bde402209dcfbf2cfb57f9f6046f44d71ac6faf87254afc7407c04eb621a6287cac126",
    ))
}

fn hex64(s: &str) -> [u8; 64] {
    let mut o = [0u8; 64];
    for i in 0..64 {
        o[i] = u8::from_str_radix(&s[2 * i..2 * i + 2], 16).unwrap();
    }
    o
}

#[contract]
struct YesVerifier;
#[contractimpl]
impl YesVerifier {
    pub fn verify_proof(_e: Env, _c: Val, _p: Bytes, _pr: Bytes) -> bool {
        true
    }
}

struct F {
    verifier: Address,
    e: Env,
    admin: Address,
    usdc: Address,
    token: Address,
    auditors: Address,
    factory: Address,
    f: PaydayFactoryClient<'static>,
    wasm_hash: BytesN<32>,
}

fn register_data(e: &Env) -> Bytes {
    RegisterData {
        payload: RegisterPayload { y: h(e), pvk: h(e) },
        proof: Bytes::new(e),
    }
    .to_xdr(e)
}

fn setup() -> F {
    let e = Env::default();
    e.cost_estimate().budget().reset_unlimited();
    e.mock_all_auths();
    e.ledger().set_timestamp(1_800_000_000);
    let admin = Address::generate(&e);
    let usdc = e
        .register_stellar_asset_contract_v2(admin.clone())
        .address();
    let verifier = e.register(YesVerifier, ());
    let auditors = e.register(AUDITOR_WASM, (admin.clone(), admin.clone()));
    let _: () = e.invoke_contract(
        &auditors,
        &Symbol::new(&e, "register_key"),
        (0u32, h(&e), admin.clone()).into_val(&e),
    );
    let token = e.register(
        ConfidentialUsdc,
        (usdc.clone(), verifier.clone(), auditors.clone()),
    );
    let wasm_hash = e.deployer().upload_contract_wasm(VAULT_WASM);
    let factory = e.register(
        PaydayFactory,
        (
            token.clone(),
            usdc.clone(),
            auditors.clone(),
            wasm_hash.clone(),
            600u64,
            verifier.clone(),
        ),
    );
    // Deploy order: hand the auditor registry's manager role to the factory.
    let manager = Symbol::new(&e, "manager");
    let _: () = e.invoke_contract(
        &auditors,
        &Symbol::new(&e, "grant_role"),
        (factory.clone(), manager.clone(), admin.clone()).into_val(&e),
    );
    let _: () = e.invoke_contract(
        &auditors,
        &Symbol::new(&e, "revoke_role"),
        (admin.clone(), manager, admin.clone()).into_val(&e),
    );
    let f = PaydayFactoryClient::new(&e, &factory);
    F {
        verifier,
        e,
        admin,
        usdc,
        token,
        auditors,
        factory,
        f,
        wasm_hash,
    }
}

fn salt(e: &Env, n: u8) -> BytesN<32> {
    BytesN::from_array(e, &[n; 32])
}

#[test]
fn create_company_deploys_registers_and_opens() {
    let s = setup();
    let e = &s.e;
    let emp = Address::generate(e);
    let predicted = s.f.vault_address(&emp, &salt(e, 1));
    assert_eq!(s.f.next_auditor_id(), 1);
    let vault = s.f.create_company(
        &emp,
        &salt(e, 1),
        &String::from_str(e, "Acme"),
        &h(e),
        &register_data(e),
    );
    assert_eq!(vault, predicted);
    assert!(s.f.is_company(&vault));
    assert!(!s.f.is_company(&Address::generate(e)));

    let v = PayrollVaultClient::new(e, &vault);
    let c = v.get_company();
    assert_eq!(c.employer, emp);
    assert_eq!(c.auditor_id, 1);
    assert_eq!(c.reclaim_delay_secs, 600);
    assert_eq!(c.token, s.token);
    assert!(c.account_open);
    // The vault's confidential account exists, under the company's auditor.
    let acct = TokenClient::new(e, &s.token).confidential_balance(&vault);
    assert_eq!(acct.auditor_id, 1);
    // The auditor key landed in the registry under id 1.
    let k: BytesN<64> =
        e.invoke_contract(&s.auditors, &Symbol::new(e, "get_key"), (1u32,).into_val(e));
    assert_eq!(k, h(e));
    // The deployed code is the uploaded vault (verification check 1).
    assert_eq!(
        vault.executable(),
        Some(Executable::Wasm(s.wasm_hash.clone()))
    );
    assert_eq!(s.f.next_auditor_id(), 2);
    let _ = (&s.admin, &s.usdc, &s.factory);
}

#[test]
fn company_created_event() {
    let s = setup();
    let e = &s.e;
    let emp = Address::generate(e);
    let vault = s.f.create_company(
        &emp,
        &salt(e, 1),
        &String::from_str(e, "Acme"),
        &h(e),
        &register_data(e),
    );
    let evs = e.events().all().filter_by_contract(&s.factory);
    assert_eq!(evs.events().len(), 1);
    let want = CompanyCreated {
        vault,
        employer: emp,
        name: String::from_str(e, "Acme"),
        auditor_id: 1,
    };
    assert_eq!(evs, std::vec![want.to_xdr(e, &s.factory)]);
}

#[test]
fn auditor_ids_increment() {
    let s = setup();
    let e = &s.e;
    for i in 1..=3u32 {
        let emp = Address::generate(e);
        let v = s.f.create_company(
            &emp,
            &salt(e, 9),
            &String::from_str(e, "Co"),
            &h(e),
            &register_data(e),
        );
        assert_eq!(PayrollVaultClient::new(e, &v).get_company().auditor_id, i);
    }
}

#[test]
fn salt_is_bound_to_employer() {
    let s = setup();
    let e = &s.e;
    let a = Address::generate(e);
    let b = Address::generate(e);
    assert_ne!(
        s.f.vault_address(&a, &salt(e, 1)),
        s.f.vault_address(&b, &salt(e, 1))
    );
    s.f.create_company(
        &a,
        &salt(e, 1),
        &String::from_str(e, "A"),
        &h(e),
        &register_data(e),
    );
    // Same employer and salt again: the address is taken.
    assert!(s
        .f
        .try_create_company(
            &a,
            &salt(e, 1),
            &String::from_str(e, "A"),
            &h(e),
            &register_data(e)
        )
        .is_err());
    // Another employer with the same salt is unaffected.
    s.f.create_company(
        &b,
        &salt(e, 1),
        &String::from_str(e, "B"),
        &h(e),
        &register_data(e),
    );
}

#[test]
fn create_company_needs_employer_auth() {
    let s = setup();
    let e = &s.e;
    let emp = Address::generate(e);
    e.set_auths(&[]);
    assert!(s
        .f
        .try_create_company(
            &emp,
            &salt(e, 1),
            &String::from_str(e, "A"),
            &h(e),
            &register_data(e)
        )
        .is_err());
}

#[test]
fn vault_account_opens_only_once() {
    let s = setup();
    let e = &s.e;
    let emp = Address::generate(e);
    let vault = s.f.create_company(
        &emp,
        &salt(e, 1),
        &String::from_str(e, "A"),
        &h(e),
        &register_data(e),
    );
    let v = PayrollVaultClient::new(e, &vault);
    assert!(v.try_open_account(&register_data(e)).is_err());
}

#[test]
fn deployer_lost_auditor_manager_role() {
    let s = setup();
    let e = &s.e;
    let res = e.try_invoke_contract::<(), soroban_sdk::Error>(
        &s.auditors,
        &Symbol::new(e, "register_key"),
        (5u32, h(e), s.admin.clone()).into_val(e),
    );
    assert!(res.is_err());
}

// Arithmetic mod q on big-endian bytes.
fn sub_q(a: &[u8; 32], b: &[u8; 32]) -> [u8; 32] {
    let mut o = [0u8; 32];
    let mut br = 0i32;
    for i in (0..32).rev() {
        let mut d = a[i] as i32 - b[i] as i32 - br;
        br = (d < 0) as i32;
        if d < 0 {
            d += 256;
        }
        o[i] = d as u8;
    }
    if br == 1 {
        let mut c = 0u32;
        for i in (0..32).rev() {
            let s = o[i] as u32 + Q[i] as u32 + c;
            o[i] = s as u8;
            c = s >> 8;
        }
    }
    o
}
fn add_q(a: &[u8; 32], b: &[u8; 32]) -> [u8; 32] {
    sub_q(a, &sub_q(&[0u8; 32], b))
}
fn scalar(n: u32) -> [u8; 32] {
    let mut b = [0u8; 32];
    for (i, x) in b.iter_mut().enumerate() {
        *x = (n as u8).wrapping_mul(31).wrapping_add(i as u8 * 7) ^ 0x5a;
    }
    b[0] &= 0x1f;
    b
}

/// v·G + r·H, with r·H by plain double-and-add (test only).
fn commit(e: &Env, v: u128, r: &[u8; 32]) -> BytesN<64> {
    let mut acc = BytesN::from_array(e, &[0u8; 64]);
    let mut base = h(e);
    for i in (0..32).rev() {
        for bit in 0..8 {
            if (r[i] >> bit) & 1 == 1 {
                acc = grumpkin_add(e, &acc, &base);
            }
            base = grumpkin_add(e, &base, &base);
        }
    }
    grumpkin_add(e, &grumpkin_mul(e, &grumpkin_gen(e), v), &acc)
}

fn grumpkin_add(e: &Env, a: &BytesN<64>, b: &BytesN<64>) -> BytesN<64> {
    stellar_contract_utils::crypto::grumpkin::Grumpkin::add(e, a, b)
}
fn grumpkin_mul(e: &Env, a: &BytesN<64>, v: u128) -> BytesN<64> {
    stellar_contract_utils::crypto::grumpkin::Grumpkin::mul(e, a, v)
}
fn grumpkin_gen(e: &Env) -> BytesN<64> {
    stellar_contract_utils::crypto::grumpkin::Grumpkin::generator(e)
}

/// Per-transaction limits on Stellar testnet, read from its config settings
/// on 2026-12-22 (`pnpm run limits:testnet`).
struct Limits;
impl Limits {
    const CPU: i64 = 400_000_000;
    const MEM: i64 = 41_943_040;
    const DISK_READ_ENTRIES: u32 = 200;
    const WRITE_ENTRIES: u32 = 200;
    const FOOTPRINT: u32 = 400;
    const WRITE_BYTES: u32 = 132_096;
    const EVENTS: u32 = 16_384;
    const TX_SIZE: u32 = 132_096;
}

/// Real proof verification is not in this local measurement (the verifier is
/// stubbed), so its cost is added: on testnet (23 Dec 2026) a settle with a
/// real proof used 109,383,270 CPU and 8,069,748 bytes of memory, against
/// 19,845,563 CPU and 3,519,085 bytes for the same vault here with the stub.
const VERIFY_CPU: i64 = 109_383_270 - 19_845_563;
const VERIFY_MEM: i64 = 8_069_748 - 3_519_085;

struct Row {
    name: &'static str,
    cpu: i64,
    mem: i64,
    reads: u32,
    disk_reads: u32,
    writes: u32,
    write_bytes: u32,
    events: u32,
    tx_bytes: u32,
}

fn pct(used: i64, limit: i64) -> f64 {
    (used as f64) * 100.0 / (limit as f64)
}

#[test]
fn cost_max_roster_25_with_compiled_vault() {
    let s = setup();
    let e = &s.e;
    let emp = Address::generate(e);
    StellarAssetClient::new(e, &s.usdc).mint(&emp, &1_000_000_000_0000000);
    let vault = s.f.create_company(
        &emp,
        &salt(e, 1),
        &String::from_str(e, "Acme"),
        &h(e),
        &register_data(e),
    );
    let v = PayrollVaultClient::new(e, &vault);
    let p = 202612u32;
    let mut rows: std::vec::Vec<Row> = std::vec::Vec::new();
    let snap = |name: &'static str, tx_bytes: u32, verify: bool| {
        let r = e.cost_estimate().resources();
        Row {
            name,
            cpu: r.instructions + if verify { VERIFY_CPU } else { 0 },
            mem: r.mem_bytes + if verify { VERIFY_MEM } else { 0 },
            reads: r.disk_read_entries + r.memory_read_entries,
            disk_reads: r.disk_read_entries,
            writes: r.write_entries,
            write_bytes: r.write_bytes,
            events: r.contract_events_size_bytes,
            tx_bytes,
        }
    };
    let sealed = SealedTerms {
        r_o: h(e),
        sealed_v: BytesN::from_array(e, &[1; 32]),
        sealed_r: BytesN::from_array(e, &[1; 32]),
        nonce: BytesN::from_array(e, &[1; 32]),
    };
    let mut terms = std::vec::Vec::new();
    let mut r_sum = [0u8; 32];
    let mut total = 0u128;
    for i in 0..payday_vault::MAX_ACTIVE {
        let w = Address::generate(e);
        TokenClient::new(e, &s.token).register(&w, &0, &register_data(e));
        let amount = 3_000_0000000u128 + i as u128 * 10;
        let r = scalar(i + 1);
        let c = commit(e, amount, &r);
        let id = v.offer_agreement(&w, &c, &sealed, &p);
        if i == payday_vault::MAX_ACTIVE - 1 {
            // Offer arguments: worker, 64-byte commitment, sealed terms, period.
            rows.push(snap("offer_agreement (25th)", 600, false));
        }
        v.accept_agreement(&id, &c);
        r_sum = add_q(&r_sum, &r);
        total += amount;
        terms.push((id, amount, r));
    }
    v.open_run(&p, &1_800_100_000);
    rows.push(snap("open_run (25)", 400, false));
    v.fund_run(&p, &(total as i128), &BytesN::from_array(e, &r_sum));
    rows.push(snap("fund_run (25)", 400, false));
    let n = terms.len();
    for (k, (id, amount, r)) in terms.iter().enumerate() {
        let r_t = scalar(100 + k as u32);
        let delta = sub_q(&r_t, r);
        let payload = TransferPayload {
            c_spend_new: h(e),
            c_transfer: commit(e, *amount, &r_t),
            r_e_point: h(e),
            v_tilde: BytesN::from_array(e, &[1; 32]),
            b_tilde: BytesN::from_array(e, &[1; 32]),
            sigma: BytesN::from_array(e, &[1; 32]),
            v_tilde_aud_r: BytesN::from_array(e, &[1; 32]),
            r_tilde_aud_r: BytesN::from_array(e, &[1; 32]),
            v_tilde_aud_s: BytesN::from_array(e, &[1; 32]),
            b_tilde_aud_s: BytesN::from_array(e, &[1; 32]),
            r_tilde_aud_s: BytesN::from_array(e, &[1; 32]),
        };
        let data = TransferData {
            payload,
            proof: Bytes::from_array(e, &[7u8; 14_592]),
        }
        .to_xdr(e);
        let data_len = data.len();
        v.settle(&p, id, &data, &BytesN::from_array(e, &delta));
        if k == n - 1 {
            // Envelope: the transfer data plus about 1.3 KB of transaction,
            // footprint and signature (testnet: 16,712 bytes in total).
            rows.push(snap(
                "settle (last of 25, closes the run)",
                data_len + 1_300,
                true,
            ));
        }
    }
    assert_eq!(v.get_run(&p).status, RunStatus::Settled);

    println!("operation | CPU | memory | reads (disk) | writes | write bytes | events | tx bytes");
    let mut worst: f64 = 0.0;
    for r in &rows {
        let ps = [
            pct(r.cpu, Limits::CPU),
            pct(r.mem, Limits::MEM),
            pct(r.reads as i64, Limits::FOOTPRINT as i64),
            pct(r.disk_reads as i64, Limits::DISK_READ_ENTRIES as i64),
            pct(r.writes as i64, Limits::WRITE_ENTRIES as i64),
            pct(r.write_bytes as i64, Limits::WRITE_BYTES as i64),
            pct(r.events as i64, Limits::EVENTS as i64),
            pct(r.tx_bytes as i64, Limits::TX_SIZE as i64),
        ];
        let max = ps.iter().cloned().fold(0.0, f64::max);
        worst = worst.max(max);
        println!(
            "{} | {} ({:.1}%) | {} ({:.1}%) | {} ({}) ({:.1}%) | {} ({:.1}%) | {} ({:.1}%) | {} ({:.1}%) | {} ({:.1}%) | max {:.1}%",
            r.name, r.cpu, ps[0], r.mem, ps[1], r.reads, r.disk_reads, ps[2], r.writes, ps[4], r.write_bytes, ps[5], r.events, ps[6], r.tx_bytes, ps[7], max
        );
    }
    // At MAX_ACTIVE, no operation may use more than 70% of any limit.
    assert!(
        worst <= 70.0,
        "an operation uses {worst:.1}% of a limit; lower MAX_ACTIVE"
    );
}

// ---- 0.2: checks, own auditor keys, join ----------------------------------

fn kpoint(e: &Env, k: u128) -> BytesN<64> {
    stellar_contract_utils::crypto::grumpkin::Grumpkin::mul(e, &h(e), k)
}

fn company(s: &F, n: u8) -> Address {
    let emp = Address::generate(&s.e);
    s.f.create_company(
        &emp,
        &salt(&s.e, n),
        &String::from_str(&s.e, "Co"),
        &h(&s.e),
        &register_data(&s.e),
    )
}

#[test]
fn factory_addr_f_equals_the_tokens() {
    let s = setup();
    let e = &s.e;
    let theirs = e.as_contract(&s.token, || {
        stellar_confidential::storage::get_address_as_field_element(e)
    });
    assert_eq!(s.f.checks().addr_f, theirs);
    assert_eq!(s.f.checks().verifier, s.verifier);
    // Every vault gets them in the creation transaction.
    let vault = company(&s, 1);
    let c = PayrollVaultClient::new(e, &vault).get_checks();
    assert_eq!(c.addr_f, theirs);
    assert_eq!(c.verifier, s.verifier);
    assert_eq!(c.auditors, s.auditors);
}

#[test]
fn register_auditor_gives_each_account_one_own_key() {
    let s = setup();
    let e = &s.e;
    let _ = company(&s, 1); // takes id 1
    let a = Address::generate(e);
    let b = Address::generate(e);
    assert_eq!(s.f.auditor_of(&a), None);
    assert_eq!(s.f.register_auditor(&a, &kpoint(e, 2)), 2);
    assert_eq!(s.f.register_auditor(&b, &kpoint(e, 3)), 3);
    assert_eq!(s.f.auditor_of(&a), Some(2));
    let k: BytesN<64> =
        e.invoke_contract(&s.auditors, &Symbol::new(e, "get_key"), (2u32,).into_val(e));
    assert_eq!(k, kpoint(e, 2));
    // One per account; nobody can replace it.
    assert_eq!(
        s.f.try_register_auditor(&a, &kpoint(e, 4)),
        Err(Ok(soroban_sdk::Error::from_contract_error(
            FactoryError::AuditorAlreadyRegistered as u32
        )))
    );
    let k: BytesN<64> =
        e.invoke_contract(&s.auditors, &Symbol::new(e, "get_key"), (2u32,).into_val(e));
    assert_eq!(k, kpoint(e, 2));
    // Company ids keep counting after own keys.
    assert_eq!(
        PayrollVaultClient::new(e, &company(&s, 2))
            .get_company()
            .auditor_id,
        4
    );
}

#[test]
fn register_auditor_rejects_bad_points_and_needs_the_account() {
    let s = setup();
    let e = &s.e;
    let a = Address::generate(e);
    assert!(s
        .f
        .try_register_auditor(&a, &BytesN::from_array(e, &[0u8; 64]))
        .is_err());
    assert!(s
        .f
        .try_register_auditor(&a, &BytesN::from_array(e, &[1u8; 64]))
        .is_err());
    assert_eq!(s.f.auditor_of(&a), None);
    e.set_auths(&[]);
    assert!(s.f.try_register_auditor(&a, &kpoint(e, 5)).is_err());
}

#[test]
fn nobody_can_rotate_a_registered_key() {
    let s = setup();
    let e = &s.e;
    let a = Address::generate(e);
    let id = s.f.register_auditor(&a, &kpoint(e, 2));
    // The deployer gave up the manager role, and so has no right to rotate.
    for who in [s.admin.clone(), a.clone()] {
        let r = e.try_invoke_contract::<(), soroban_sdk::Error>(
            &s.auditors,
            &Symbol::new(e, "rotate_key"),
            (id, kpoint(e, 9), who).into_val(e),
        );
        assert!(r.is_err());
    }
    // Only the factory's own code can act as the factory, and it never calls
    // rotate_key: from outside, naming the factory as operator fails.
    e.set_auths(&[]);
    let r = e.try_invoke_contract::<(), soroban_sdk::Error>(
        &s.auditors,
        &Symbol::new(e, "rotate_key"),
        (id, kpoint(e, 9), s.factory.clone()).into_val(e),
    );
    assert!(r.is_err());
    e.mock_all_auths();
    let k: BytesN<64> =
        e.invoke_contract(&s.auditors, &Symbol::new(e, "get_key"), (id,).into_val(e));
    assert_eq!(k, kpoint(e, 2));
}

#[test]
fn join_registers_key_account_and_request_in_one_call() {
    let s = setup();
    let e = &s.e;
    let vault = company(&s, 1);
    let w = Address::generate(e);
    let invite = BytesN::from_array(e, &[7u8; 32]);
    let id =
        s.f.join(&w, &vault, &invite, &kpoint(e, 11), &register_data(e));
    // One authorization, by the worker, covering the whole call.
    let auths = e.auths();
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, w);
    assert_eq!(id, 2);
    assert_eq!(s.f.auditor_of(&w), Some(2));
    let acct = TokenClient::new(e, &s.token).confidential_balance(&w);
    assert_eq!(acct.auditor_id, 2);
    let joins = PayrollVaultClient::new(e, &vault).get_joins(&invite);
    assert_eq!(joins.len(), 1);
    assert_eq!(joins.get(0).unwrap(), w);
}

#[test]
fn join_only_for_this_factorys_companies_and_only_once() {
    let s = setup();
    let e = &s.e;
    let vault = company(&s, 1);
    let w = Address::generate(e);
    let invite = BytesN::from_array(e, &[7u8; 32]);
    assert_eq!(
        s.f.try_join(
            &w,
            &Address::generate(e),
            &invite,
            &kpoint(e, 11),
            &register_data(e)
        ),
        Err(Ok(soroban_sdk::Error::from_contract_error(
            FactoryError::NotACompany as u32
        )))
    );
    s.f.join(&w, &vault, &invite, &kpoint(e, 11), &register_data(e));
    assert!(s
        .f
        .try_join(&w, &vault, &invite, &kpoint(e, 12), &register_data(e))
        .is_err());
    e.set_auths(&[]);
    let w2 = Address::generate(e);
    assert!(s
        .f
        .try_join(&w2, &vault, &invite, &kpoint(e, 13), &register_data(e))
        .is_err());
}
