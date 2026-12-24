//! `PaydayFactory`: creates companies.
//!
//! `create_company` registers the company's auditor key under the next free
//! id, deploys the vault and registers the vault's confidential account, all
//! in one transaction. The factory has no admin and exposes no key rotation.
#![no_std]

soroban_sdk::contractmeta!(key = "name", val = "Private Payday factory");
soroban_sdk::contractmeta!(
    key = "description",
    val = "Creates Private Payday payroll vaults and records which vaults it created."
);
soroban_sdk::contractmeta!(key = "binver", val = "0.1.0");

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

/// The factory's configuration, fixed at deployment and passed to every vault it creates.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct FactoryConfig {
    /// The confidential token contract the vaults use.
    pub token: Address,
    /// The underlying SEP-41 asset the vaults are funded with. The default demo deployment
    /// uses a test dollar, not USDC; the field name is historical.
    pub usdc: Address,
    /// The auditor registry where each company's auditor key is registered.
    pub auditors: Address,
    /// SHA-256 hash of the vault wasm the factory deploys.
    pub vault_wasm: BytesN<32>,
    /// Seconds after `pay_by` before an employer may reclaim an unpaid item.
    pub reclaim_delay_secs: u64,
}

#[contracttype]
#[derive(Clone)]
enum Key {
    Config,
    NextAuditorId,
    Company(Address),
}

/// Emitted by `create_company`.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CompanyCreated {
    /// The new vault.
    #[topic]
    pub vault: Address,
    /// The employer who created it.
    #[topic]
    pub employer: Address,
    /// The company name. Public and not checked.
    pub name: String,
    /// The company's auditor id.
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
    /// Stores the factory's configuration. It cannot change later.
    ///
    /// # Arguments
    ///
    /// * `token` - The confidential token contract.
    /// * `usdc` - The underlying SEP-41 asset.
    /// * `auditors` - The auditor registry. The factory must hold its manager role.
    /// * `vault_wasm` - SHA-256 hash of the uploaded vault wasm.
    /// * `reclaim_delay_secs` - Passed to every vault: seconds after `pay_by` before unpaid
    ///   items can be reclaimed.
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

    /// Returns the address `create_company` deploys to for this employer and salt. The
    /// vault's registration proof is bound to it, so clients call this first.
    ///
    /// # Arguments
    ///
    /// * `employer` - The employer's account. The salt is bound to it.
    /// * `salt` - Any 32 bytes chosen by the employer.
    ///
    /// # Authorization
    ///
    /// Anyone may call.
    pub fn vault_address(e: Env, employer: Address, salt: BytesN<32>) -> Address {
        let s = deploy_salt(&e, &employer, &salt);
        e.deployer().with_current_contract(s).deployed_address()
    }

    /// Returns the auditor id the next company will receive. Ids count from 1.
    ///
    /// # Authorization
    ///
    /// Anyone may call.
    pub fn next_auditor_id(e: Env) -> u32 {
        e.storage().instance().get(&Key::NextAuditorId).unwrap()
    }

    /// Creates a company in one transaction and returns its vault address: registers the
    /// auditor key under the next auditor id, deploys the vault and registers the vault's
    /// confidential account on the token.
    ///
    /// # Arguments
    ///
    /// * `employer` - The employer's account.
    /// * `salt` - Any 32 bytes; with `employer` it fixes the vault address.
    /// * `name` - The company name. Public and not checked.
    /// * `auditor_point` - The company's auditor public key, a Grumpkin point as
    ///   `be(x) || be(y)`.
    /// * `register_data` - The token's registration data for the vault's account. Its proof
    ///   must be bound to `vault_address(employer, salt)`.
    ///
    /// # Authorization
    ///
    /// `employer`.
    ///
    /// # Errors
    ///
    /// Fails, and changes nothing, if a vault already exists for this employer and salt, or if
    /// the auditor registry or the token rejects the registration.
    ///
    /// # Events
    ///
    /// `CompanyCreated`, plus the registry's and the token's registration events.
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

    /// Returns true if this factory created `vault`, false otherwise. Verification uses it to
    /// confirm a vault is genuine.
    ///
    /// # Arguments
    ///
    /// * `vault` - Any contract address.
    ///
    /// # Authorization
    ///
    /// Anyone may call.
    pub fn is_company(e: Env, vault: Address) -> bool {
        e.storage()
            .persistent()
            .get(&Key::Company(vault))
            .unwrap_or(false)
    }

    /// Returns the factory's configuration.
    ///
    /// # Authorization
    ///
    /// Anyone may call.
    pub fn config(e: Env) -> FactoryConfig {
        config(&e)
    }
}

#[cfg(test)]
mod test;
