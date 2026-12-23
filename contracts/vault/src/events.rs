//! Vault events. None of them carries a salary, a blinding value or a key:
//! commitments, `delta`, `r_sum` and totals are public by design.

use crate::types::{AgreementStatus, RunStatus, SealedTerms};
use soroban_sdk::{contractevent, Address, BytesN};

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AgreementOffered {
    #[topic]
    pub agreement_id: u32,
    #[topic]
    pub worker: Address,
    pub c_agreed: BytesN<64>,
    pub sealed: SealedTerms,
    pub start_period: u32,
}

#[contractevent(topics = ["agreement_status"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AgreementStatusChanged {
    #[topic]
    pub agreement_id: u32,
    #[topic]
    pub worker: Address,
    pub status: AgreementStatus,
    pub last_period: u32,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RunOpened {
    #[topic]
    pub period: u32,
    pub pay_by: u64,
    pub roster_len: u32,
    pub c_sum: BytesN<64>,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RunFunded {
    #[topic]
    pub period: u32,
    pub total: i128,
    pub r_sum: BytesN<32>,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ItemSettled {
    #[topic]
    pub period: u32,
    #[topic]
    pub agreement_id: u32,
    pub worker: Address,
    pub c_transfer: BytesN<64>,
    pub delta: BytesN<32>,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ItemReleased {
    #[topic]
    pub period: u32,
    #[topic]
    pub agreement_id: u32,
    pub worker: Address,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ItemReclaimed {
    #[topic]
    pub period: u32,
    #[topic]
    pub agreement_id: u32,
    pub c_transfer: BytesN<64>,
    pub delta: BytesN<32>,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RunClosed {
    #[topic]
    pub period: u32,
    pub status: RunStatus,
    pub settled: u32,
    pub reclaimed: u32,
}
