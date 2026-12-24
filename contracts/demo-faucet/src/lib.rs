//! `DemoFaucet`: a SEP-41 test dollar ("Payday Test Dollar", PTD, 7 decimals)
//! with a capped self-service mint, so the demo needs no captcha faucet. It
//! is a test dollar for the demo deployment only, not USDC.
//!
//! Anyone may mint to their own address, up to `per_call` units per call and
//! `per_account` units in total. There is no owner and no other mint path.
#![no_std]

soroban_sdk::contractmeta!(key = "name", val = "Payday Test Dollar faucet");
soroban_sdk::contractmeta!(
    key = "description",
    val = "A SEP-41 test dollar (PTD, 7 decimals) for the Private Payday demo, with a capped self-service mint."
);
soroban_sdk::contractmeta!(key = "binver", val = "0.1.0");

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, Address,
    Env, MuxedAddress, String,
};
use stellar_tokens::fungible::{Base, FungibleToken};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
/// Errors returned by the faucet. The numbers are stable.
pub enum FaucetError {
    /// The amount is not positive or is above the per-call limit, or the constructor's limits
    /// are invalid.
    InvalidAmount = 1,
    /// The mint would take the account above its total limit.
    CapExceeded = 2,
}

#[contracttype]
#[derive(Clone)]
enum Key {
    Limits,
    Minted(Address),
}

/// The mint limits, fixed at deployment. Amounts in base units (7 decimals).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Limits {
    /// The most one `mint` call may mint.
    pub per_call: i128,
    /// The most one account may mint in total.
    pub per_account: i128,
}

/// Emitted by `mint`, after the token's own mint event.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct FaucetMint {
    /// The account minted to.
    #[topic]
    pub to: Address,
    /// The amount minted, in base units (7 decimals).
    pub amount: i128,
}

const DAY_IN_LEDGERS: u32 = 17_280;

#[contract]
pub struct DemoFaucet;

#[contractimpl]
impl DemoFaucet {
    /// Sets the token metadata (Payday Test Dollar, PTD, 7 decimals) and the mint limits.
    ///
    /// # Arguments
    ///
    /// * `per_call` - The most one `mint` call may mint, in base units. Must be positive.
    /// * `per_account` - The most one account may mint in total. Must be at least `per_call`.
    ///
    /// # Errors
    ///
    /// * `InvalidAmount` - The limits are invalid.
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

    /// Mints test dollars to an account, within the limits.
    ///
    /// # Arguments
    ///
    /// * `to` - The account to mint to.
    /// * `amount` - The amount, in base units (7 decimals).
    ///
    /// # Authorization
    ///
    /// `to`, so nobody can use up another account's allowance.
    ///
    /// # Errors
    ///
    /// * `InvalidAmount` - `amount` is not positive or is above `per_call`.
    /// * `CapExceeded` - The account's total would go above `per_account`.
    ///
    /// # Events
    ///
    /// The token's `Mint` event, then `FaucetMint`.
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

    /// Returns the mint limits.
    ///
    /// # Authorization
    ///
    /// Anyone may call.
    pub fn limits(e: &Env) -> Limits {
        e.storage().instance().get(&Key::Limits).unwrap()
    }

    /// Returns how much an account has minted so far, in base units; 0 if it never minted.
    ///
    /// # Arguments
    ///
    /// * `account` - Any account.
    ///
    /// # Authorization
    ///
    /// Anyone may call.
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
