//! Grumpkin helpers for the match check and the funding check.
//!
//! Two moduli appear here and must not be mixed:
//! - `r_mod` (BN254 scalar field): point **coordinates**. Enforced by
//!   `Grumpkin::is_on_curve`, which rejects non-canonical coordinates.
//! - `q` (Grumpkin group order): **blinding scalars** (`delta`, `r_sum`).
//!   [`Scalar`] is the only way to bring one in, and it rejects `>= q`.

use soroban_sdk::{crypto::bn254::Bn254Fr, BytesN, Env, U256};
use stellar_contract_utils::crypto::grumpkin::Grumpkin;

/// Grumpkin group order `q`, big-endian.
pub const Q: [u8; 32] = [
    0x30, 0x64, 0x4e, 0x72, 0xe1, 0x31, 0xa0, 0x29, 0xb8, 0x50, 0x45, 0xb6, 0x81, 0x81, 0x58, 0x5d,
    0x97, 0x81, 0x6a, 0x91, 0x68, 0x71, 0xca, 0x8d, 0x3c, 0x20, 0x8c, 0x16, 0xd8, 0x7c, 0xfd, 0x47,
];

/// Lookup table for `s·H`: a 4-tooth, 64-column fixed-base comb (960 bytes;
/// kept small because on-chain code pays rent by size).
/// `gen_h_comb.py` regenerates it. Entry `i` (1..=15) is
/// `sum over set bits j of i: 2^(64·j)·H`, stored as `be(x) || be(y)`.
const TEETH: usize = 4;
const COLUMNS: usize = 64;
static H_COMB: &[u8; 960] = include_bytes!("h_comb.bin");

/// A blinding scalar known to be canonical modulo `q`.
#[derive(Clone)]
pub struct Scalar([u8; 32]);

impl Scalar {
    /// Returns `None` if `b >= q`. Big-endian byte comparison is numeric comparison.
    pub fn mod_q(b: &BytesN<32>) -> Option<Scalar> {
        let a = b.to_array();
        if a < Q {
            Some(Scalar(a))
        } else {
            None
        }
    }

    fn bit(&self, n: usize) -> usize {
        ((self.0[31 - n / 8] >> (n % 8)) & 1) as usize
    }
}

/// True iff `p` is a canonical, on-curve, non-identity point.
pub fn is_valid_commitment(e: &Env, p: &BytesN<64>) -> bool {
    !Grumpkin::is_identity(p) && Grumpkin::is_on_curve(e, p)
}

/// True iff `p` is a canonical on-curve point or the identity.
pub fn is_valid_point(e: &Env, p: &BytesN<64>) -> bool {
    Grumpkin::is_identity(p) || Grumpkin::is_on_curve(e, p)
}

fn fr(e: &Env, v: u32) -> Bn254Fr {
    Bn254Fr::from_u256(U256::from_u32(e, v))
}

fn comb_entry(e: &Env, i: usize) -> (Bn254Fr, Bn254Fr) {
    let o = (i - 1) * 64;
    let mut x = [0u8; 32];
    let mut y = [0u8; 32];
    x.copy_from_slice(&H_COMB[o..o + 32]);
    y.copy_from_slice(&H_COMB[o + 32..o + 64]);
    (
        Bn254Fr::from_bytes(BytesN::from_array(e, &x)),
        Bn254Fr::from_bytes(BytesN::from_array(e, &y)),
    )
}

/// `s·H` with the comb table. Affine arithmetic.
///
/// The accumulator meets a table point with equal x only if `s` is crafted for
/// it; that case panics, which reverts the caller's transaction and moves nothing.
pub fn mul_h(e: &Env, s: &Scalar) -> BytesN<64> {
    let two = fr(e, 2);
    let three = fr(e, 3);
    let zero = fr(e, 0);
    let mut acc: Option<(Bn254Fr, Bn254Fr)> = None;
    for col in (0..COLUMNS).rev() {
        if let Some((x, y)) = acc.take() {
            // Doubling. y = 0 cannot occur: Grumpkin has odd prime order.
            let l = three.clone() * (x.clone() * x.clone()) * (two.clone() * y.clone()).inv();
            let nx = l.clone() * l.clone() - x.clone() - x.clone();
            let ny = l * (x - nx.clone()) - y;
            acc = Some((nx, ny));
        }
        let mut i = 0usize;
        for tooth in 0..TEETH {
            i |= s.bit(col + COLUMNS * tooth) << tooth;
        }
        if i == 0 {
            continue;
        }
        let (px, py) = comb_entry(e, i);
        acc = Some(match acc {
            None => (px, py),
            Some((x, y)) => {
                let dx = px.clone() - x.clone();
                if dx == zero {
                    panic!("exceptional comb addition");
                }
                let l = (py - y.clone()) * dx.inv();
                let nx = l.clone() * l.clone() - x.clone() - px;
                let ny = l * (x - nx.clone()) - y;
                (nx, ny)
            }
        });
    }
    match acc {
        None => Grumpkin::identity(e),
        Some((x, y)) => Grumpkin::from_xy(e, &x, &y),
    }
}

/// `v·G + r·H`.
pub fn commit(e: &Env, v: u128, r: &Scalar) -> BytesN<64> {
    let vg = Grumpkin::mul(e, &Grumpkin::generator(e), v);
    Grumpkin::add(e, &vg, &mul_h(e, r))
}

/// The match check: `C_transfer == C_agreed + delta·H`. Both points must
/// already be validated.
pub fn payment_matches(
    e: &Env,
    c_agreed: &BytesN<64>,
    c_transfer: &BytesN<64>,
    delta: &Scalar,
) -> bool {
    Grumpkin::add(e, c_agreed, &mul_h(e, delta)) == *c_transfer
}

pub fn add(e: &Env, a: &BytesN<64>, b: &BytesN<64>) -> BytesN<64> {
    Grumpkin::add(e, a, b)
}

pub fn identity(e: &Env) -> BytesN<64> {
    Grumpkin::identity(e)
}
