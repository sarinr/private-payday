extern crate std;

use super::*;
use soroban_sdk::testutils::Address as _;

fn setup() -> (Env, DemoFaucetClient<'static>) {
    let e = Env::default();
    e.mock_all_auths();
    let id = e.register(DemoFaucet, (1_000_0000000i128, 5_000_0000000i128));
    let c = DemoFaucetClient::new(&e, &id);
    (e, c)
}

#[test]
fn metadata_and_mint() {
    let (e, c) = setup();
    assert_eq!(c.decimals(), 7);
    assert_eq!(c.symbol(), String::from_str(&e, "PTD"));
    assert_eq!(c.name(), String::from_str(&e, "Payday Test Dollar"));
    let a = Address::generate(&e);
    c.mint(&a, &1_000_0000000);
    assert_eq!(c.balance(&a), 1_000_0000000);
    assert_eq!(c.minted(&a), 1_000_0000000);
}

#[test]
fn mint_requires_recipient_auth() {
    let e = Env::default();
    let id = e.register(DemoFaucet, (10i128, 100i128));
    let c = DemoFaucetClient::new(&e, &id);
    let a = Address::generate(&e);
    assert!(c.try_mint(&a, &1).is_err());
}

#[test]
fn per_call_cap() {
    let (e, c) = setup();
    let a = Address::generate(&e);
    assert_eq!(
        c.try_mint(&a, &1_000_0000001),
        Err(Ok(FaucetError::InvalidAmount.into()))
    );
    assert_eq!(
        c.try_mint(&a, &0),
        Err(Ok(FaucetError::InvalidAmount.into()))
    );
    assert_eq!(
        c.try_mint(&a, &-1),
        Err(Ok(FaucetError::InvalidAmount.into()))
    );
}

#[test]
fn per_account_cap() {
    let (e, c) = setup();
    let a = Address::generate(&e);
    for _ in 0..5 {
        c.mint(&a, &1_000_0000000);
    }
    assert_eq!(c.try_mint(&a, &1), Err(Ok(FaucetError::CapExceeded.into())));
    // Another account has its own allowance.
    let b = Address::generate(&e);
    c.mint(&b, &1);
}

#[test]
fn transfer_works_as_sep41() {
    let (e, c) = setup();
    let a = Address::generate(&e);
    let b = Address::generate(&e);
    c.mint(&a, &100);
    c.transfer(&a, &b, &40);
    assert_eq!(c.balance(&a), 60);
    assert_eq!(c.balance(&b), 40);
}
