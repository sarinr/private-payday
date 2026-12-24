//! `ConfidentialUSDC`: OpenZeppelin's `ConfidentialToken` (v0.8.0) over a
//! SEP-41 underlying asset, with `NoHooks` and no admin functions.
//!
//! The constructor wires the underlying asset, verifier registry and auditor
//! registry once. Nothing can change them afterwards: the contract exposes no
//! admin, upgrade, freeze or clawback entry point.
#![no_std]

soroban_sdk::contractmeta!(key = "name", val = "Private Payday confidential token");
soroban_sdk::contractmeta!(
    key = "description",
    val = "OpenZeppelin's confidential token over one SEP-41 asset, with no admin functions."
);
soroban_sdk::contractmeta!(key = "binver", val = "0.1.0");

use soroban_sdk::{contract, contractimpl, Address, Bytes, Env};
use stellar_confidential::{
    storage as confidential, ConfidentialAccount, ConfidentialToken, NoHooks, SpenderDelegation,
};

#[contract]
pub struct ConfidentialUsdc;

#[contractimpl]
impl ConfidentialUsdc {
    /// Sets the underlying asset, the verifier registry and the auditor registry. Nothing can
    /// change them later.
    ///
    /// # Arguments
    ///
    /// * `underlying` - The SEP-41 asset that deposits take in and withdrawals pay out.
    /// * `verifier` - The registry of proof verification keys.
    /// * `auditor` - The registry of auditor keys.
    pub fn __constructor(e: &Env, underlying: Address, verifier: Address, auditor: Address) {
        confidential::set_underlying_asset(e, &underlying);
        confidential::set_verifier(e, &verifier);
        confidential::set_auditor(e, &auditor);
        confidential::set_address_as_field_element(e);
    }
}

#[contractimpl(contracttrait)]
impl ConfidentialToken for ConfidentialUsdc {
    type Hooks = NoHooks;
}

#[cfg(test)]
mod test;
