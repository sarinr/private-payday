//! Test harness: the real OpenZeppelin token code (`confidential-usdc`) and
//! auditor registry, with a verifier stub that accepts every proof. Proof
//! soundness is OpenZeppelin's; these tests cover the vault's own rules.
//! Real proofs are exercised on testnet (docs/EVIDENCE.md).
extern crate std;

mod errors;
mod expiry;
mod fixtures;
mod flows;
mod invariants;
mod property;

use crate::curve::{self, Scalar};
use crate::*;
use confidential_usdc::ConfidentialUsdc;
use soroban_sdk::{
    contract, contractimpl,
    testutils::{Address as _, Ledger},
    token::{Client as SepClient, StellarAssetClient},
    xdr::ToXdr,
    Address, Bytes, BytesN, Env, IntoVal, String, Symbol, Val,
};
use std::vec::Vec as StdVec;
use stellar_confidential::{RegisterData, RegisterPayload, TransferData, TransferPayload};

pub const T0: u64 = 1_800_000_000;
pub const DAY: u64 = 86_400;
pub const DELAY: u64 = 30 * DAY;
const AUDITOR_WASM: &[u8] = include_bytes!("../../../testdata/confidential_auditor_example.wasm");

/// Verifier stub: accepts every proof unless switched off with `set_ok(false)`.
#[contract]
pub struct StubVerifier;
#[contractimpl]
impl StubVerifier {
    pub fn set_ok(e: Env, ok: bool) {
        e.storage().instance().set(&0u32, &ok);
    }
    pub fn verify_proof(e: Env, _c: Val, _p: Bytes, _pr: Bytes) -> bool {
        e.storage().instance().get(&0u32).unwrap_or(true)
    }
}

/// Deterministic xorshift64* so property tests are reproducible.
pub struct Rng(u64);
impl Rng {
    pub fn new(seed: u64) -> Self {
        Rng(seed.max(1))
    }
    pub fn next(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        self.0 = x;
        x.wrapping_mul(0x2545_F491_4F6C_DD1D)
    }
    pub fn below(&mut self, n: u64) -> u64 {
        self.next() % n
    }
    /// A random nonzero scalar below 2^253 < q.
    pub fn scalar(&mut self) -> [u8; 32] {
        let mut b = [0u8; 32];
        for c in b.chunks_mut(8) {
            c.copy_from_slice(&self.next().to_be_bytes());
        }
        b[0] &= 0x1f;
        b[31] |= 1;
        b
    }
}

// ---- arithmetic modulo q on big-endian byte arrays --------------------------

pub fn sub_q(a: &[u8; 32], b: &[u8; 32]) -> [u8; 32] {
    let mut o = [0u8; 32];
    let mut borrow = 0i32;
    for i in (0..32).rev() {
        let mut d = a[i] as i32 - b[i] as i32 - borrow;
        borrow = (d < 0) as i32;
        if d < 0 {
            d += 256;
        }
        o[i] = d as u8;
    }
    if borrow == 1 {
        let mut carry = 0u32;
        for i in (0..32).rev() {
            let s = o[i] as u32 + Q[i] as u32 + carry;
            o[i] = s as u8;
            carry = s >> 8;
        }
    }
    o
}

pub fn add_q(a: &[u8; 32], b: &[u8; 32]) -> [u8; 32] {
    sub_q(a, &sub_q(&[0u8; 32], b))
}

pub fn commit(e: &Env, v: u128, r: &[u8; 32]) -> BytesN<64> {
    curve::commit(e, v, &Scalar::mod_q(&BytesN::from_array(e, r)).unwrap())
}

pub fn point(e: &Env, r: &[u8; 32]) -> BytesN<64> {
    curve::mul_h(e, &Scalar::mod_q(&BytesN::from_array(e, r)).unwrap())
}

pub fn b32(e: &Env, b: &[u8; 32]) -> BytesN<32> {
    BytesN::from_array(e, b)
}

// ---- harness ----------------------------------------------------------------

#[derive(Clone)]
pub struct Terms {
    pub id: u32,
    pub worker: Address,
    pub v: u128,
    pub r_a: [u8; 32],
    pub c: BytesN<64>,
}

pub struct H {
    pub e: Env,
    pub employer: Address,
    pub usdc: Address,
    pub token: Address,
    pub vault: Address,
    pub verifier: Address,
    pub v: PayrollVaultClient<'static>,
    pub rng: Rng,
}

impl H {
    pub fn new() -> H {
        Self::with_seed(7)
    }

    pub fn with_seed(seed: u64) -> H {
        let e = Env::default();
        e.cost_estimate().budget().reset_unlimited();
        e.mock_all_auths();
        e.ledger().set_timestamp(T0);
        let mut rng = Rng::new(seed);
        let admin = Address::generate(&e);
        let employer = Address::generate(&e);
        let usdc = e
            .register_stellar_asset_contract_v2(admin.clone())
            .address();
        StellarAssetClient::new(&e, &usdc).mint(&employer, &1_000_000_000_0000000);
        let verifier = e.register(StubVerifier, ());
        let auditor = e.register(AUDITOR_WASM, (admin.clone(), admin.clone()));
        for id in 0..2u32 {
            let k = point(&e, &rng.scalar());
            let _: () = e.invoke_contract(
                &auditor,
                &Symbol::new(&e, "register_key"),
                (id, k, admin.clone()).into_val(&e),
            );
        }
        let token = e.register(ConfidentialUsdc, (usdc.clone(), verifier.clone(), auditor));
        let vault = e.register(
            PayrollVault,
            (
                employer.clone(),
                String::from_str(&e, "Acme"),
                token.clone(),
                usdc.clone(),
                1u32,
                DELAY,
            ),
        );
        let v = PayrollVaultClient::new(&e, &vault);
        let mut h = H {
            e,
            employer,
            usdc,
            token,
            vault,
            verifier,
            v,
            rng,
        };
        let data = h.register_data();
        h.v.open_account(&data);
        // The employer has its own confidential account, for reclaims.
        let emp = h.employer.clone();
        h.register(&emp);
        h
    }

    pub fn register_data(&mut self) -> Bytes {
        let y = point(&self.e, &self.rng.scalar());
        let pvk = point(&self.e, &self.rng.scalar());
        RegisterData {
            payload: RegisterPayload { y, pvk },
            proof: Bytes::new(&self.e),
        }
        .to_xdr(&self.e)
    }

    pub fn register(&mut self, who: &Address) {
        let data = self.register_data();
        TokenClient::new(&self.e, &self.token).register(who, &0, &data);
    }

    pub fn worker(&mut self) -> Address {
        let w = Address::generate(&self.e);
        self.register(&w);
        w
    }

    pub fn sealed(&mut self) -> SealedTerms {
        SealedTerms {
            r_o: point(&self.e, &self.rng.scalar()),
            sealed_v: b32(&self.e, &self.rng.scalar()),
            sealed_r: b32(&self.e, &self.rng.scalar()),
            nonce: b32(&self.e, &self.rng.scalar()),
        }
    }

    /// Offer without accepting.
    pub fn offer(&mut self, worker: &Address, v: u128, start: u32) -> Terms {
        let r_a = self.rng.scalar();
        let c = commit(&self.e, v, &r_a);
        let sealed = self.sealed();
        let id = self.v.offer_agreement(worker, &c, &sealed, &start);
        Terms {
            id,
            worker: worker.clone(),
            v,
            r_a,
            c,
        }
    }

    /// Register a new worker, offer and accept.
    pub fn hire(&mut self, v: u128, start: u32) -> Terms {
        let w = self.worker();
        let t = self.offer(&w, v, start);
        self.v.accept_agreement(&t.id, &t.c);
        t
    }

    pub fn funding(&self, roster: &[Terms]) -> (i128, BytesN<32>) {
        let mut total = 0u128;
        let mut r = [0u8; 32];
        for t in roster {
            total += t.v;
            r = add_q(&r, &t.r_a);
        }
        (total as i128, b32(&self.e, &r))
    }

    pub fn open(&self, period: u32) {
        self.v
            .open_run(&period, &(self.e.ledger().timestamp() + 7 * DAY));
    }

    pub fn fund(&self, period: u32, roster: &[Terms]) {
        let (total, r) = self.funding(roster);
        self.v.fund_run(&period, &total, &r);
    }

    /// A transfer paying `amount` against agreement `t`, with the honest delta.
    pub fn payment(&mut self, t: &Terms, amount: u128) -> (Bytes, BytesN<32>) {
        let r_t = self.rng.scalar();
        let delta = sub_q(&r_t, &t.r_a);
        (
            self.transfer_data(commit(&self.e, amount, &r_t)),
            b32(&self.e, &delta),
        )
    }

    pub fn transfer_data(&mut self, c_transfer: BytesN<64>) -> Bytes {
        let e = &self.e;
        let f = |rng: &mut Rng| b32(e, &rng.scalar());
        let payload = TransferPayload {
            c_spend_new: point(e, &self.rng.scalar()),
            c_transfer,
            r_e_point: point(e, &self.rng.scalar()),
            v_tilde: f(&mut self.rng),
            b_tilde: f(&mut self.rng),
            sigma: f(&mut self.rng),
            v_tilde_aud_r: f(&mut self.rng),
            r_tilde_aud_r: f(&mut self.rng),
            v_tilde_aud_s: f(&mut self.rng),
            b_tilde_aud_s: f(&mut self.rng),
            r_tilde_aud_s: f(&mut self.rng),
        };
        TransferData {
            payload,
            proof: Bytes::from_array(e, &[7u8; 64]),
        }
        .to_xdr(e)
    }

    pub fn settle(&mut self, period: u32, t: &Terms) {
        let (d, delta) = self.payment(t, t.v);
        self.v.settle(&period, &t.id, &d, &delta);
    }

    pub fn usdc_balance(&self, who: &Address) -> i128 {
        SepClient::new(&self.e, &self.usdc).balance(who)
    }

    /// The token's commitments for an account (spendable, receiving).
    pub fn ct_account(&self, who: &Address) -> (BytesN<64>, BytesN<64>) {
        let a = TokenClient::new(&self.e, &self.token).confidential_balance(who);
        (a.spendable_commitment, a.receiving_commitment)
    }

    pub fn status(&self, period: u32) -> RunStatus {
        self.v.get_run(&period).status
    }

    pub fn item(&self, period: u32, id: u32) -> Item {
        self.v
            .get_items(&period)
            .iter()
            .find(|i| i.agreement_id == id)
            .unwrap()
    }

    /// XDR of every event the vault published in the last invocation.
    pub fn vault_events_xdr(&self) -> StdVec<StdVec<u8>> {
        use soroban_sdk::testutils::Events;
        use soroban_sdk::xdr::{Limits, WriteXdr};
        self.e
            .events()
            .all()
            .filter_by_contract(&self.vault)
            .events()
            .iter()
            .map(|ev| ev.to_xdr(Limits::none()).unwrap())
            .collect()
    }

    pub fn set_time(&self, t: u64) {
        self.e.ledger().set_timestamp(t);
    }
}
