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
soroban_sdk::contractmeta!(key = "binver", val = "0.2.0");

use soroban_poseidon::poseidon2_hash;
use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    crypto::bn254::Bn254Fr, panic_with_error, xdr::ToXdr, Address, Bytes, BytesN,
    ContractExecutable, Env, String, U256,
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
    fn init_checks(e: Env, verifier: Address, auditors: Address, addr_f: BytesN<32>);
    fn request_join(e: Env, worker: Address, invite_id: BytesN<32>);
}

#[contractclient(name = "TokenClient")]
pub trait TokenApi {
    fn register(e: Env, account: Address, auditor_id: u32, data: Bytes);
}

/// Errors returned by the factory. The numbers are stable.
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum FactoryError {
    /// The account already registered its own auditor key.
    AuditorAlreadyRegistered = 1,
    /// The vault was not created by this factory.
    NotACompany = 2,
}

/// What vaults need to check payday plans, fixed when the factory is deployed.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct FactoryChecks {
    /// The verifier the token uses.
    pub verifier: Address,
    /// The token's address as a field element, as the token computes it.
    pub addr_f: BytesN<32>,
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
    Checks,
    AuditorOf(Address),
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

/// Emitted by `register_auditor` and `join`: an account registered its own auditor key.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AuditorRegistered {
    /// The account.
    #[topic]
    pub account: Address,
    /// Its new auditor id.
    pub auditor_id: u32,
}

#[contract]
pub struct PaydayFactory;

// Same as OpenZeppelin's private `address_to_field` (stellar-confidential
// 0.8.0, storage.rs): Poseidon2 over the address strkey in two 28-byte limbs.
fn address_to_field(e: &Env, addr: &Address) -> BytesN<32> {
    let strkey = addr.to_string();
    let mut buf = [0u8; 56];
    strkey.copy_into_slice(&mut buf);
    let limb = |le: &[u8]| {
        let mut be = [0u8; 32];
        for (i, b) in le.iter().enumerate() {
            be[31 - i] = *b;
        }
        U256::from_be_bytes(e, &Bytes::from_array(e, &be))
    };
    let inputs = soroban_sdk::vec![e, U256::from_u32(e, 1), limb(&buf[..28]), limb(&buf[28..])];
    let h: U256 = poseidon2_hash::<4, Bn254Fr>(e, &inputs);
    BytesN::<32>::try_from(h.to_be_bytes()).unwrap()
}

fn take_auditor_id(e: &Env) -> u32 {
    let id: u32 = e.storage().instance().get(&Key::NextAuditorId).unwrap();
    e.storage()
        .instance()
        .set(&Key::NextAuditorId, &id.checked_add(1).unwrap());
    id
}

fn register_own_auditor(e: &Env, account: &Address, point: &BytesN<64>) -> u32 {
    let key = Key::AuditorOf(account.clone());
    if e.storage().persistent().has(&key) {
        panic_with_error!(e, FactoryError::AuditorAlreadyRegistered);
    }
    let id = take_auditor_id(e);
    bump_instance(e);
    // The registry rejects the identity and points off the curve, and never
    // replaces a registered id.
    AuditorClient::new(e, &config(e).auditors).register_key(
        &id,
        point,
        &e.current_contract_address(),
    );
    e.storage().persistent().set(&key, &id);
    e.storage()
        .persistent()
        .extend_ttl(&key, THRESHOLD, EXTEND_TO);
    AuditorRegistered {
        account: account.clone(),
        auditor_id: id,
    }
    .publish(e);
    id
}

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
    /// * `verifier` - The verifier the token uses, passed to every vault to check payday plans.
    pub fn __constructor(
        e: Env,
        token: Address,
        usdc: Address,
        auditors: Address,
        vault_wasm: BytesN<32>,
        reclaim_delay_secs: u64,
        verifier: Address,
    ) {
        let addr_f = address_to_field(&e, &token);
        e.storage()
            .instance()
            .set(&Key::Checks, &FactoryChecks { verifier, addr_f });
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

    /// Returns the verifier and the token's field element passed to every vault.
    ///
    /// # Authorization
    ///
    /// Anyone may call.
    pub fn checks(e: Env) -> FactoryChecks {
        e.storage().instance().get(&Key::Checks).unwrap()
    }

    /// Registers an account's own auditor key under the next free id and returns the id. The
    /// account then registers on the token with it, so only it can read its own spending.
    /// One key per account; nobody can replace it.
    ///
    /// # Arguments
    ///
    /// * `account` - The account.
    /// * `point` - Its auditor public key, a Grumpkin point as `be(x) || be(y)`.
    ///
    /// # Authorization
    ///
    /// `account`.
    ///
    /// # Errors
    ///
    /// * `AuditorAlreadyRegistered` - The account already has one.
    /// * The registry's errors for the identity or a point off the curve.
    ///
    /// # Events
    ///
    /// `AuditorRegistered`, plus the registry's event.
    pub fn register_auditor(e: Env, account: Address, point: BytesN<64>) -> u32 {
        account.require_auth();
        register_own_auditor(&e, &account, &point)
    }

    /// Returns the auditor id an account registered for itself, if any.
    ///
    /// # Arguments
    ///
    /// * `account` - Any account.
    ///
    /// # Authorization
    ///
    /// Anyone may call.
    pub fn auditor_of(e: Env, account: Address) -> Option<u32> {
        e.storage().persistent().get(&Key::AuditorOf(account))
    }

    /// Lets a new worker join with one approval: registers their own auditor key, registers
    /// their confidential account on the token under it, and asks to join `vault` through
    /// the invite. It adds nobody to payroll. Returns the auditor id.
    ///
    /// # Arguments
    ///
    /// * `worker` - The worker's account.
    /// * `vault` - A company vault created by this factory.
    /// * `invite_id` - The random id from the invite link.
    /// * `auditor_point` - The worker's auditor public key.
    /// * `register_data` - The token's registration data for the worker's account, with its proof.
    ///
    /// # Authorization
    ///
    /// `worker`, once for the whole call.
    ///
    /// # Errors
    ///
    /// * `NotACompany` - `vault` was not created by this factory.
    /// * `AuditorAlreadyRegistered` - The worker already has an auditor key.
    /// * The token's and the vault's errors (an account registered before, a full invite).
    ///
    /// # Events
    ///
    /// `AuditorRegistered`, the token's registration event and the vault's `JoinRequested`.
    pub fn join(
        e: Env,
        worker: Address,
        vault: Address,
        invite_id: BytesN<32>,
        auditor_point: BytesN<64>,
        register_data: Bytes,
    ) -> u32 {
        worker.require_auth();
        if !Self::is_company(e.clone(), vault.clone()) {
            panic_with_error!(&e, FactoryError::NotACompany);
        }
        let id = register_own_auditor(&e, &worker, &auditor_point);
        TokenClient::new(&e, &config(&e).token).register(&worker, &id, &register_data);
        VaultClient::new(&e, &vault).request_join(&worker, &invite_id);
        id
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
        let auditor_id = take_auditor_id(&e);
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

        let checks = Self::checks(e.clone());
        let vc = VaultClient::new(&e, &vault);
        vc.init_checks(&checks.verifier, &c.auditors, &checks.addr_f);
        vc.open_account(&register_data);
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
