//! `PaydayFactory`: creates companies.
//!
//! `create_company` registers the company's auditor key under the next free
//! id, deploys the vault and registers the vault's confidential account, all
//! in one transaction. The factory has no admin and exposes no key rotation.
#![no_std]

use soroban_sdk::{
    contract, contractclient, contractevent, contractimpl, contracttype, xdr::ToXdr, Address,
    Bytes, BytesN, ContractExecutable, Env, String,
};

/// The auditor registry entry point the factory uses (OpenZeppelin example).
#[contractclient(name = "AuditorClient")]
pub trait AuditorApi {
    fn register_key(e: Env, auditor_id: u32, point: BytesN<64>, operator: Address);
}

/// The vault entry point the factory calls right after deploying it.
#[contractclient(name = "VaultClient")]
pub trait VaultApi {
    fn open_account(e: Env, register_data: Bytes);
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct FactoryConfig {
    pub token: Address,
    pub usdc: Address,
    pub auditors: Address,
    pub vault_wasm: BytesN<32>,
    pub reclaim_delay_secs: u64,
}

#[contracttype]
#[derive(Clone)]
enum Key {
    Config,
    NextAuditorId,
    Company(Address),
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CompanyCreated {
    #[topic]
    pub vault: Address,
    #[topic]
    pub employer: Address,
    pub name: String,
    pub auditor_id: u32,
}

#[contract]
pub struct PaydayFactory;

fn config(e: &Env) -> FactoryConfig {
    e.storage().instance().get(&Key::Config).unwrap()
}

/// Storage lifetime policy: on write, if fewer than 29 days remain, extend to 30 days.
const DAY_IN_LEDGERS: u32 = 17_280;
const EXTEND_TO: u32 = 30 * DAY_IN_LEDGERS;
const THRESHOLD: u32 = EXTEND_TO - DAY_IN_LEDGERS;

fn bump_instance(e: &Env) {
    e.storage().instance().extend_ttl(THRESHOLD, EXTEND_TO);
}

/// Binds the caller's salt to the employer, so no one can take another
/// employer's vault address.
fn deploy_salt(e: &Env, employer: &Address, salt: &BytesN<32>) -> BytesN<32> {
    let mut b = employer.clone().to_xdr(e);
    b.append(&Bytes::from_array(e, &salt.to_array()));
    e.crypto().sha256(&b).into()
}

#[contractimpl]
impl PaydayFactory {
    /// `reclaim_delay_secs` is passed to every vault: 30 days for real use, a
    /// short delay for the demo deployment.
    pub fn __constructor(
        e: Env,
        token: Address,
        usdc: Address,
        auditors: Address,
        vault_wasm: BytesN<32>,
        reclaim_delay_secs: u64,
    ) {
        let c = FactoryConfig {
            token,
            usdc,
            auditors,
            vault_wasm,
            reclaim_delay_secs,
        };
        e.storage().instance().set(&Key::Config, &c);
        e.storage().instance().set(&Key::NextAuditorId, &1u32);
        bump_instance(&e);
    }

    /// The address `create_company(employer, salt, ..)` deploys to. The
    /// vault's registration proof is bound to it, so clients call this first.
    pub fn vault_address(e: Env, employer: Address, salt: BytesN<32>) -> Address {
        let s = deploy_salt(&e, &employer, &salt);
        e.deployer().with_current_contract(s).deployed_address()
    }

    /// The auditor id the next company will receive.
    pub fn next_auditor_id(e: Env) -> u32 {
        e.storage().instance().get(&Key::NextAuditorId).unwrap()
    }

    pub fn create_company(
        e: Env,
        employer: Address,
        salt: BytesN<32>,
        name: String,
        auditor_point: BytesN<64>,
        register_data: Bytes,
    ) -> Address {
        employer.require_auth();
        let c = config(&e);
        let auditor_id = Self::next_auditor_id(e.clone());
        e.storage()
            .instance()
            .set(&Key::NextAuditorId, &auditor_id.checked_add(1).unwrap());
        bump_instance(&e);

        AuditorClient::new(&e, &c.auditors).register_key(
            &auditor_id,
            &auditor_point,
            &e.current_contract_address(),
        );

        let vault = e
            .deployer()
            .with_current_contract(deploy_salt(&e, &employer, &salt))
            .deploy_contract(
                ContractExecutable::Wasm(c.vault_wasm),
                (
                    employer.clone(),
                    name.clone(),
                    c.token,
                    c.usdc,
                    auditor_id,
                    c.reclaim_delay_secs,
                ),
            );
        let key = Key::Company(vault.clone());
        e.storage().persistent().set(&key, &true);
        e.storage()
            .persistent()
            .extend_ttl(&key, THRESHOLD, EXTEND_TO);

        VaultClient::new(&e, &vault).open_account(&register_data);
        CompanyCreated {
            vault: vault.clone(),
            employer,
            name,
            auditor_id,
        }
        .publish(&e);
        vault
    }

    /// True iff this factory created `vault`. Public verification check 1.
    pub fn is_company(e: Env, vault: Address) -> bool {
        e.storage()
            .persistent()
            .get(&Key::Company(vault))
            .unwrap_or(false)
    }

    pub fn config(e: Env) -> FactoryConfig {
        config(&e)
    }
}

#[cfg(test)]
mod test;
