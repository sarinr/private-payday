use soroban_sdk::{contracterror, contracttype, Address, BytesN, String};

// Agreements per company, counting open offers and active agreements.
pub const MAX_ACTIVE: u32 = 25;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    NotEmployer = 1,
    NotWorker = 2,
    AlreadyOpen = 3,
    AgreementNotFound = 4,
    InvalidAgreementStatus = 5,
    CommitmentMismatch = 6,
    InvalidCommitment = 7,
    WorkerNotRegistered = 8,
    TooManyAgreements = 9,
    EndTooEarly = 10,
    InvalidScalar = 11,
    InvalidPeriod = 12,
    PeriodOutOfOrder = 13,
    PayByInPast = 14,
    RunNotFound = 15,
    InvalidRunStatus = 16,
    FundingMismatch = 17,
    ItemNotFound = 18,
    ItemNotPending = 19,
    PaymentDoesNotMatchAgreement = 20,
    ReclaimNotAllowed = 21,
    MalformedTransferData = 22,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum AgreementStatus {
    Offered = 0,
    Active = 1,
    Declined = 2,
    Withdrawn = 3,
    Ended = 4,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum RunStatus {
    Open = 0,
    Cancelled = 1,
    Funded = 2,
    Settled = 3,
    ClosedIncomplete = 4,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum ItemStatus {
    Pending = 0,
    Settled = 1,
    Released = 2,
    Reclaimed = 3,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Company {
    pub employer: Address,
    pub name: String,
    pub token: Address,
    pub usdc: Address,
    pub auditor_id: u32,
    pub reclaim_delay_secs: u64,
    // True once the vault's confidential account is registered.
    pub account_open: bool,
}

// Agreement terms sealed to the worker's viewing key. Stored, because RPC
// drops events after about 7 days.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SealedTerms {
    pub r_o: BytesN<64>,
    pub sealed_v: BytesN<32>,
    pub sealed_r: BytesN<32>,
    pub nonce: BytesN<32>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Agreement {
    pub id: u32,
    pub worker: Address,
    pub c_agreed: BytesN<64>,
    pub status: AgreementStatus,
    pub start_period: u32,
    // 0 = open-ended.
    pub last_period: u32,
    pub accepted_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Run {
    pub period: u32,
    pub status: RunStatus,
    pub pay_by: u64,
    pub roster_len: u32,
    pub settled: u32,
    pub reclaimed: u32,
    pub c_sum: BytesN<64>,
    pub total: i128,
    // `R = Σ r_a mod q` from funding, so funding can be verified without
    // events. Zero until funded.
    pub r_sum: BytesN<32>,
    // Times this period was opened again after a cancel.
    pub reopened: u32,
    pub opened_at: u64,
    pub funded_at: u64,
    pub closed_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Item {
    pub agreement_id: u32,
    pub worker: Address,
    pub c_agreed: BytesN<64>,
    pub status: ItemStatus,
    pub c_transfer: Option<BytesN<64>>,
    pub delta: Option<BytesN<32>>,
    pub settled_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    // Instance
    Company,
    NextAgreementId,
    // Last opened period, 0 before the first run.
    LastOpened,
    // Ids of agreements that are `Offered` or `Active`.
    Live,
    // Persistent
    Agreement(u32),
    Sealed(u32),
    Run(u32),
    Item(u32, u32),
    Roster(u32),
}
