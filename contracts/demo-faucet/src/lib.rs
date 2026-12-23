//! `DemoFaucet`: a SEP-41 test dollar ("Payday Test Dollar", PTD, 7 decimals)
//! with a capped self-service mint, so the demo needs no captcha faucet. It
//! is a test dollar for the demo deployment only, not USDC.
//!
//! Anyone may mint to their own address, up to `per_call` units per call and
//! `per_account` units in total. There is no owner and no other mint path.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, Address,
    Env, MuxedAddress, String,
};
use stellar_tokens::fungible::{Base, FungibleToken};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum FaucetError {
    InvalidAmount = 1,
    CapExceeded = 2,
}

#[contracttype]
#[derive(Clone)]
enum Key {
    Limits,
    Minted(Address),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Limits {
    pub per_call: i128,
    pub per_account: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct FaucetMint {
    #[topic]
    pub to: Address,
    pub amount: i128,
}

const DAY_IN_LEDGERS: u32 = 17_280;

#[contract]
pub struct DemoFaucet;

#[contractimpl]
impl DemoFaucet {
    pub fn __constructor(e: &Env, per_call: i128, per_account: i128) {
        if per_call <= 0 || per_account < per_call {
            panic_with_error!(e, FaucetError::InvalidAmount);
        }
        Base::set_metadata(
            e,
            7,
            String::from_str(e, "Payday Test Dollar"),
            String::from_str(e, "PTD"),
        );
        e.storage().instance().set(
            &Key::Limits,
            &Limits {
                per_call,
                per_account,
            },
        );
    }

    /// Mint `amount` test dollars to `to`. `to` must authorize, so nobody can
    /// use up another address's allowance.
    pub fn mint(e: &Env, to: Address, amount: i128) {
        to.require_auth();
        let limits = Self::limits(e);
        if amount <= 0 || amount > limits.per_call {
            panic_with_error!(e, FaucetError::InvalidAmount);
        }
        let key = Key::Minted(to.clone());
        let so_far: i128 = e.storage().persistent().get(&key).unwrap_or(0);
        let total = so_far
            .checked_add(amount)
            .unwrap_or_else(|| panic_with_error!(e, FaucetError::CapExceeded));
        if total > limits.per_account {
            panic_with_error!(e, FaucetError::CapExceeded);
        }
        e.storage().persistent().set(&key, &total);
        e.storage()
            .persistent()
            .extend_ttl(&key, 29 * DAY_IN_LEDGERS, 30 * DAY_IN_LEDGERS);
        e.storage()
            .instance()
            .extend_ttl(29 * DAY_IN_LEDGERS, 30 * DAY_IN_LEDGERS);
        Base::mint(e, &to, amount);
        FaucetMint { to, amount }.publish(e);
    }

    pub fn limits(e: &Env) -> Limits {
        e.storage().instance().get(&Key::Limits).unwrap()
    }

    pub fn minted(e: &Env, account: Address) -> i128 {
        e.storage()
            .persistent()
            .get(&Key::Minted(account))
            .unwrap_or(0)
    }
}

#[contractimpl(contracttrait)]
impl FungibleToken for DemoFaucet {
    type ContractType = Base;
}

#[cfg(test)]
mod test;
