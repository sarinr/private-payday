//! `ConfidentialUSDC`: OpenZeppelin's `ConfidentialToken` (v0.8.0) over a
//! SEP-41 underlying asset, with `NoHooks` and no admin functions.
//!
//! The constructor wires the underlying asset, verifier registry and auditor
//! registry once. Nothing can change them afterwards: the contract exposes no
//! admin, upgrade, freeze or clawback entry point.
#![no_std]

use soroban_sdk::{contract, contractimpl, Address, Bytes, Env};
use stellar_confidential::{
    storage as confidential, ConfidentialAccount, ConfidentialToken, NoHooks, SpenderDelegation,
};

#[contract]
pub struct ConfidentialUsdc;

#[contractimpl]
impl ConfidentialUsdc {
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
