extern crate std;

use super::*;
use soroban_sdk::{
    contract, contractimpl, testutils::Address as _, token, xdr::ToXdr, Bytes, BytesN, IntoVal,
    Symbol, Val,
};
use stellar_confidential::{RegisterData, RegisterPayload};

#[contract]
struct YesVerifier;
#[contractimpl]
impl YesVerifier {
    pub fn verify_proof(_e: Env, _c: Val, _p: Bytes, _pr: Bytes) -> bool {
        true
    }
}

const AUDITOR_WASM: &[u8] = include_bytes!("../../testdata/confidential_auditor_example.wasm");

// The Pedersen generator H: a valid, non-identity point.
fn h(e: &Env) -> BytesN<64> {
    BytesN::from_array(
        e,
        &hex64("054aa86a73cb8a34525e5bbed6e43ba1198e860f5f3950268f71df4591bde402209dcfbf2cfb57f9f6046f44d71ac6faf87254afc7407c04eb621a6287cac126"),
    )
}
fn hex64(s: &str) -> [u8; 64] {
    let mut o = [0u8; 64];
    for i in 0..64 {
        o[i] = u8::from_str_radix(&s[2 * i..2 * i + 2], 16).unwrap();
    }
    o
}

#[test]
fn constructor_wires_and_deposit_works() {
    let e = Env::default();
    e.mock_all_auths_allowing_non_root_auth();
    let admin = Address::generate(&e);
    let usdc = e
        .register_stellar_asset_contract_v2(admin.clone())
        .address();
    let verifier = e.register(YesVerifier, ());
    let auditor = e.register(AUDITOR_WASM, (admin.clone(), admin.clone()));
    let hp = h(&e);
    let _: () = e.invoke_contract(
        &auditor,
        &Symbol::new(&e, "register_key"),
        (0u32, hp.clone(), admin.clone()).into_val(&e),
    );
    let ct = e.register(ConfidentialUsdc, (usdc.clone(), verifier, auditor));
    let client = ConfidentialUsdcClient::new(&e, &ct);

    let alice = Address::generate(&e);
    token::StellarAssetClient::new(&e, &usdc).mint(&alice, &1_000);
    let data = RegisterData {
        payload: RegisterPayload {
            y: hp.clone(),
            pvk: hp.clone(),
        },
        proof: Bytes::new(&e),
    }
    .to_xdr(&e);
    client.register(&alice, &0, &data);
    client.deposit(&alice, &alice, &400);
    assert_eq!(token::Client::new(&e, &usdc).balance(&alice), 600);
    assert_eq!(token::Client::new(&e, &usdc).balance(&ct), 400);
    let acct = client.confidential_balance(&alice);
    assert_eq!(acct.auditor_id, 0);
}
