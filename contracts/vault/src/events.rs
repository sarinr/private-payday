//! Vault events. None of them carries a salary, a blinding value or a key:
//! commitments, `delta`, `r_sum` and totals are public by design.

use crate::types::{AgreementStatus, RunStatus, SealedTerms};
use soroban_sdk::{contractevent, Address, BytesN};

/// Emitted by `offer_agreement`.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AgreementOffered {
    /// The new agreement's id.
    #[topic]
    pub agreement_id: u32,
    /// The worker it is offered to.
    #[topic]
    pub worker: Address,
    /// The salary commitment, as `be(x) || be(y)`.
    pub c_agreed: BytesN<64>,
    /// The salary and blinding value, encrypted to the worker.
    pub sealed: SealedTerms,
    /// The first paid period, `YYYYMM`.
    pub start_period: u32,
}

/// Emitted when an agreement is accepted, declined, withdrawn, given an end date or ended.
#[contractevent(topics = ["agreement_status"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AgreementStatusChanged {
    /// The agreement id.
    #[topic]
    pub agreement_id: u32,
    /// The agreement's worker.
    #[topic]
    pub worker: Address,
    /// The new status.
    pub status: AgreementStatus,
    /// The last paid period, `YYYYMM`; 0 means no end date.
    pub last_period: u32,
}

/// Emitted by `open_run`.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RunOpened {
    /// The month, `YYYYMM`.
    #[topic]
    pub period: u32,
    /// Unix seconds by which the employer means to pay.
    pub pay_by: u64,
    /// Number of roster items.
    pub roster_len: u32,
    /// Sum of the roster's salary commitments, as `be(x) || be(y)`.
    pub c_sum: BytesN<64>,
}

/// Emitted by `fund_run`.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RunFunded {
    /// The month, `YYYYMM`.
    #[topic]
    pub period: u32,
    /// The public payroll total, in base units of the underlying asset.
    pub total: i128,
    /// The sum of the roster's blinding values modulo `q`, big-endian.
    pub r_sum: BytesN<32>,
}

/// Emitted by `settle` when a worker is paid.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ItemSettled {
    /// The month, `YYYYMM`.
    #[topic]
    pub period: u32,
    /// The agreement paid.
    #[topic]
    pub agreement_id: u32,
    /// The worker paid.
    pub worker: Address,
    /// The payment's commitment, as `be(x) || be(y)`.
    pub c_transfer: BytesN<64>,
    /// The blinding difference with `C_transfer = C_agreed + delta*H`, big-endian.
    pub delta: BytesN<32>,
}

/// Emitted by `release_item`.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ItemReleased {
    /// The month, `YYYYMM`.
    #[topic]
    pub period: u32,
    /// The agreement whose item was given up.
    #[topic]
    pub agreement_id: u32,
    /// The worker who gave it up.
    pub worker: Address,
}

/// Emitted by `reclaim_item` when an item's escrow returns to the employer.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ItemReclaimed {
    /// The month, `YYYYMM`.
    #[topic]
    pub period: u32,
    /// The agreement whose item was reclaimed.
    #[topic]
    pub agreement_id: u32,
    /// The returned amount's commitment, as `be(x) || be(y)`.
    pub c_transfer: BytesN<64>,
    /// The blinding difference with `C_transfer = C_agreed + delta*H`, big-endian.
    pub delta: BytesN<32>,
}

/// Emitted when a run closes (every item settled or reclaimed) or is cancelled.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RunClosed {
    /// The month, `YYYYMM`.
    #[topic]
    pub period: u32,
    /// `Settled`, `ClosedIncomplete` or `Cancelled`.
    pub status: RunStatus,
    /// Number of items paid to workers.
    pub settled: u32,
    /// Number of items returned to the employer.
    pub reclaimed: u32,
}
