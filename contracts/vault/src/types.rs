use soroban_sdk::{contracterror, contracttype, Address, Bytes, BytesN, String, Vec};

// Agreements per company, counting open offers and active agreements.
pub const MAX_ACTIVE: u32 = 25;
// Join requests kept per invite id.
pub const MAX_JOINS: u32 = 5;
// How far ahead `pay_by` may be when a plan is signed.
pub const MAX_PLAN_AHEAD_SECS: u64 = 90 * 86_400;

/// Errors returned by the payroll vault. The numbers are stable.
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// The caller of `end_agreement` is neither the employer nor the worker of the agreement.
    NotEmployer = 1,
    /// An offer was addressed to the employer or to the vault itself.
    NotWorker = 2,
    /// The vault's account is already registered, or a run for this period exists and was not cancelled.
    AlreadyOpen = 3,
    /// No agreement has this id.
    AgreementNotFound = 4,
    /// The agreement is not in the status this call needs (`Offered` or `Active`).
    InvalidAgreementStatus = 5,
    /// The commitment passed to `accept_agreement` differs from the stored offer.
    CommitmentMismatch = 6,
    /// The commitment is not a canonical point on the Grumpkin curve, or is the identity.
    InvalidCommitment = 7,
    /// The worker has no confidential account on the token.
    WorkerNotRegistered = 8,
    /// The vault already has 25 open offers and active agreements.
    TooManyAgreements = 9,
    /// The requested last period is earlier than the caller may choose.
    EndTooEarly = 10,
    /// A scalar (`delta` or `r_sum`) is not below the Grumpkin group order `q`.
    InvalidScalar = 11,
    /// The period is not a valid `YYYYMM` month (year 2000 to 9999), or an end date would move later.
    InvalidPeriod = 12,
    /// The period breaks the order of runs: a skipped month, a first run that is not the earliest active start, a start period that is already opened, or a cancel of a run that is not the latest.
    PeriodOutOfOrder = 13,
    /// `pay_by` is not after the current ledger time.
    PayByInPast = 14,
    /// No run exists for this period.
    RunNotFound = 15,
    /// The run is not in the status this call needs, or `pay_by` has passed for `cancel_run`.
    InvalidRunStatus = 16,
    /// `total` is not positive, or `total*G + r_sum*H` differs from the run's `c_sum`.
    FundingMismatch = 17,
    /// The run has no roster item for this agreement.
    ItemNotFound = 18,
    /// The roster item is already settled, released or reclaimed (or, for `reclaim_item`, not pending or released).
    ItemNotPending = 19,
    /// The hidden payment does not equal the signed salary: `C_transfer != C_agreed + delta*H`.
    PaymentDoesNotMatchAgreement = 20,
    /// The item is still pending and `pay_by + reclaim_delay_secs` has not passed.
    ReclaimNotAllowed = 21,
    /// `transfer_data` does not decode as the token's transfer data, or its `C_transfer` is neither a canonical curve point nor the identity.
    MalformedTransferData = 22,
    /// A payday plan exists: funding, `settle`, `reclaim_item`, a second plan, and releasing an item of the planned run are refused until it is paid or discarded.
    PlanActive = 23,
    /// No payday plan exists.
    NoPlan = 24,
    /// The plan is armed: nobody can change or discard it.
    PlanArmed = 25,
    /// The plan is not armed yet, so it cannot be paid.
    PlanNotArmed = 26,
    /// The plan does not list every roster item of the run exactly once, or the run already has a paid, released or reclaimed item.
    PlanNotComplete = 27,
    /// The uploaded payment does not match the hash the employer signed for its position.
    PlanHashMismatch = 28,
    /// The next payment to check has not been uploaded.
    PlanNotUploaded = 29,
    /// The payment's proof does not verify against the chain state it must continue from.
    PlanBadProof = 30,
    /// `pay_by` has not been reached.
    BeforePayday = 31,
    /// `pay_by` is more than 90 days ahead, longer than plan storage can be kept alive safely.
    PayByTooFar = 32,
    /// The run has no funding commitment.
    NoCommitment = 33,
    /// The vault's plain token balance does not cover the committed total, or a sweep asks for more than the surplus.
    InsufficientBalance = 34,
    /// The proof checker is already set.
    ChecksAlreadySet = 35,
    /// The proof checker is not set (a vault created by an older factory).
    ChecksNotSet = 36,
    /// This invite already has the maximum number of join requests.
    JoinFull = 37,
    /// An offer list is empty or longer than the agreement limit.
    InvalidOfferList = 38,
    /// The amount is not positive.
    InvalidAmount = 39,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
/// Where an agreement is in its life.
pub enum AgreementStatus {
    /// Offered by the employer, not yet answered by the worker.
    Offered = 0,
    /// Accepted by the worker; included in every run from its start period to its last period.
    Active = 1,
    /// Declined by the worker.
    Declined = 2,
    /// Withdrawn by the employer before the worker answered.
    Withdrawn = 3,
    /// Past its last period, or ended before its start; no later run includes it.
    Ended = 4,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
/// Where a monthly run is in its life.
pub enum RunStatus {
    /// Opened with its roster, not yet funded.
    Open = 0,
    /// Cancelled before funding; the period may be opened again.
    Cancelled = 1,
    /// Funded; items can be settled, released or reclaimed.
    Funded = 2,
    /// Closed with every item paid.
    Settled = 3,
    /// Closed with at least one item reclaimed by the employer.
    ClosedIncomplete = 4,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
/// Where one roster item (one worker's pay for one month) is.
pub enum ItemStatus {
    /// Waiting for payment.
    Pending = 0,
    /// Paid to the worker through the match check.
    Settled = 1,
    /// Given up by the worker; the employer may reclaim it at once.
    Released = 2,
    /// Returned to the employer through the match check.
    Reclaimed = 3,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
/// A company's configuration, fixed when the factory deploys the vault.
pub struct Company {
    /// The employer's account. It signs offers, runs, funding and reclaims.
    pub employer: Address,
    /// The company name given at creation. Public and not checked.
    pub name: String,
    /// The confidential token contract that holds the escrow and makes payments.
    pub token: Address,
    /// The underlying SEP-41 asset the employer funds runs with. The default demo deployment uses a test dollar, not USDC; the field name is historical.
    pub usdc: Address,
    /// The company's auditor id in the auditor registry.
    pub auditor_id: u32,
    /// Seconds after `pay_by` before the employer may reclaim an unpaid item.
    pub reclaim_delay_secs: u64,
    /// True once the vault's confidential account is registered.
    pub account_open: bool,
}

/// The salary and its blinding value, encrypted to the worker's viewing key.
/// Kept in storage, because RPC drops events after about 7 days. The vault
/// stores these bytes and never reads them; the layout below is the one
/// this project's client writes.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SealedTerms {
    /// The ephemeral point `e*H`, encoded as `be(x) || be(y)`.
    pub r_o: BytesN<64>,
    /// The salary plus a one-time pad, big-endian, modulo the BN254 scalar field.
    pub sealed_v: BytesN<32>,
    /// The blinding value plus a one-time pad, big-endian, modulo the BN254 scalar field.
    pub sealed_r: BytesN<32>,
    /// A random value mixed into both pads, big-endian.
    pub nonce: BytesN<32>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
/// A hidden salary agreed between the employer and one worker.
pub struct Agreement {
    /// The agreement id, counting from 1.
    pub id: u32,
    /// The worker's account. Payments go only here.
    pub worker: Address,
    /// The Pedersen commitment `v*G + r_a*H` to the monthly salary `v` (in base units of the underlying asset) with blinding value `r_a`, as `be(x) || be(y)` on Grumpkin.
    pub c_agreed: BytesN<64>,
    /// The agreement's status.
    pub status: AgreementStatus,
    /// The first paid period, `YYYYMM`.
    pub start_period: u32,
    /// The last paid period, `YYYYMM`; 0 means no end date.
    pub last_period: u32,
    /// Ledger time of acceptance in Unix seconds; 0 until accepted.
    pub accepted_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
/// One month's payroll run.
pub struct Run {
    /// The month, `YYYYMM`.
    pub period: u32,
    /// The run's status.
    pub status: RunStatus,
    /// Unix seconds by which the employer means to pay. Payment after it is still accepted; reclaiming unpaid items starts `reclaim_delay_secs` later.
    pub pay_by: u64,
    /// Number of roster items.
    pub roster_len: u32,
    /// Number of items paid to workers.
    pub settled: u32,
    /// Number of items returned to the employer.
    pub reclaimed: u32,
    /// Sum of the roster's `c_agreed` commitments, as `be(x) || be(y)`; 64 zero bytes (the identity) for an empty roster.
    pub c_sum: BytesN<64>,
    /// The public total the employer funded, in base units of the underlying asset; 0 until funded.
    pub total: i128,
    /// The sum of the roster's blinding values modulo `q`, set by funding, big-endian, so funding can be checked without events; zero until funded.
    pub r_sum: BytesN<32>,
    /// Times this period was opened again after a cancel.
    pub reopened: u32,
    /// Ledger time the run was opened, Unix seconds.
    pub opened_at: u64,
    /// Ledger time the run was funded, Unix seconds; 0 until funded.
    pub funded_at: u64,
    /// Ledger time the run closed or was cancelled, Unix seconds; 0 while open or funded.
    pub closed_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
/// One worker's pay for one run, copied from the agreement when the run opens.
pub struct Item {
    /// The agreement this item pays.
    pub agreement_id: u32,
    /// The recipient, from the agreement.
    pub worker: Address,
    /// The agreed salary commitment, from the agreement.
    pub c_agreed: BytesN<64>,
    /// The item's status.
    pub status: ItemStatus,
    /// The commitment of the payment that settled or reclaimed the item, as `be(x) || be(y)`; none while pending or released.
    pub c_transfer: Option<BytesN<64>>,
    /// The blinding difference with `C_transfer = C_agreed + delta*H`, big-endian, below `q`; none while pending or released.
    pub delta: Option<BytesN<32>>,
    /// Ledger time of settlement or reclaim, Unix seconds; 0 before.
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
    // Proof checker set by the factory: verifier, auditor registry, addr_f.
    Checks,
    // The single payday plan (at most one at a time, vault-wide).
    Plan,
    // Uploaded plan payment, by position.
    PlanPayment(u32),
    // Funding commitment for an Open run.
    Commitment(u32),
    // Sum of committed totals not yet funded.
    Reserved,
    // Join requests for one invite id (temporary storage).
    Joins(BytesN<32>),
    // Set when a plan for this run was discarded: its payments are public, so
    // `settle` for the run needs the employer until `pay_by`.
    Discarded(u32),
}

/// Contracts and values the vault needs to check payday plans, set once by the factory.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Checks {
    /// The verifier the token uses for proofs.
    pub verifier: Address,
    /// The auditor registry the token uses.
    pub auditors: Address,
    /// The token's address as a field element, as the token computes it.
    pub addr_f: BytesN<32>,
}

/// The payday plan: the ordered, prepared payments for one funded run.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Plan {
    /// The planned run.
    pub period: u32,
    /// Agreement id of each payment, in payment order.
    pub ids: Vec<u32>,
    /// `sha256(transfer_data || delta)` of each payment, in payment order, signed by the employer.
    pub hashes: Vec<BytesN<32>>,
    /// Bit `i` is set once payment `i` is uploaded.
    pub uploaded: u32,
    /// Payments checked so far, from the start.
    pub checked: u32,
    /// Payments paid so far, from the start.
    pub paid: u32,
    /// The vault's spendable commitment when the plan was signed; the first payment starts from it.
    pub start: BytesN<64>,
    /// The spendable commitment the next payment to check must start from.
    pub next_spend: BytesN<64>,
    /// The run's `pay_by`: the plan can be paid from then on.
    pub pay_by: u64,
    /// Ledger time the employer signed the plan.
    pub signed_at: u64,
    /// Ledger time every payment passed its check, or 0.
    pub armed_at: u64,
}

/// One prepared payment, uploaded by anyone.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PlanPayment {
    /// The token's transfer data, with its proof.
    pub transfer_data: Bytes,
    /// `delta` for the match check.
    pub delta: BytesN<32>,
}

/// An upload: a prepared payment and its position in the plan.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PlanUpload {
    /// Position in the plan, from 0.
    pub index: u32,
    /// The token's transfer data, with its proof.
    pub transfer_data: Bytes,
    /// `delta` for the match check.
    pub delta: BytesN<32>,
}

/// A run's funding commitment: what `fund_from_balance` deposits.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Commitment {
    /// The exact total, in base units of the underlying asset.
    pub total: i128,
    /// The sum of the roster's blinding values, modulo `q`.
    pub r_sum: BytesN<32>,
}

/// One offer for `offer_agreements`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Offer {
    /// The worker's account. It must have a confidential account on the token.
    pub worker: Address,
    /// The commitment to the salary.
    pub c_agreed: BytesN<64>,
    /// The salary and blinding value encrypted to the worker's viewing key.
    pub sealed: SealedTerms,
    /// The first paid period, `YYYYMM`.
    pub start_period: u32,
}
