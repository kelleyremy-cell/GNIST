//! On-chain account layouts.
//!
//! Layout rules (do not break these in future versions):
//! 1. Every field is fixed-size. No `Vec`, `String` or `Option` — an `Option<Pubkey>`
//!    is 1 or 33 bytes depending on its value, which would shift every later offset
//!    and break `memcmp` filters. "Unset" pubkeys are `Pubkey::default()`.
//! 2. Fields are only ever appended by carving bytes out of the *front* of `reserved`
//!    and shrinking it by the same amount. Total account size never changes, so
//!    existing accounts read correctly under the new program with zero migration
//!    and no `realloc`. Reserved bytes are zero, so a new field reads as `0` / default
//!    on old accounts — design new fields so that zero is a sensible value.
//! 3. Enum variants are only ever appended (Borsh stores the variant index as u8).
//! 4. `version` records which layout wrote the account.
//! 5. Every PDA stores its canonical bump, and later instructions re-derive with
//!    `bump = account.bump` instead of searching again.

use anchor_lang::prelude::*;

use crate::constants::*;

/// Program-wide settings. One per program: `["gnist", "config"]`.
#[account]
#[derive(InitSpace)]
pub struct Config {
    pub version: u8,
    pub bump: u8,
    /// Can update `platform`, `mint` and `admin`. Cannot touch any escrow or vault.
    pub admin: Pubkey,
    /// Wallet that receives the 5% fee (fee goes to this wallet's token account).
    pub platform: Pubkey,
    /// The only mint new escrows may use (USDC).
    pub mint: Pubkey,
    /// Zeroed space for future fields. See module docs.
    pub reserved: [u8; 22],
}

/// One per project: `["gnist", "escrow", project_id]`.
#[account]
#[derive(InitSpace)]
pub struct Escrow {
    // --- 8 bytes of small fields --------------------------------------------
    pub version: u8,
    pub bump: u8,
    pub vault_bump: u8,
    pub status: EscrowStatus,
    /// Number of milestones the founder declared at `initialize`.
    pub milestone_count: u8,
    /// Number of milestone PDAs created so far (must equal `milestone_count` to fund).
    pub milestones_added: u8,
    /// Always `FEE_BPS` (500). Stored so indexers can read it without the program.
    pub fee_bps: u16,
    // --- pubkeys --------------------------------------------------------------
    pub founder: Pubkey,
    /// `Pubkey::default()` until `hire`.
    pub developer: Pubkey,
    pub mint: Pubkey,
    pub vault: Pubkey,
    pub project_id: [u8; 32],
    // --- amounts (token base units) -------------------------------------------
    /// Sum of all milestone amounts. This is what `fund` moves into the vault.
    pub total_amount: u64,
    /// Gross amount of milestones released (developer payout + platform fee).
    pub released_amount: u64,
    /// Amount of milestones refunded to the founder.
    pub refunded_amount: u64,
    /// Total platform fees paid out of this escrow.
    pub fees_paid: u64,
    // --- timestamps (unix seconds) --------------------------------------------
    pub created_at: i64,
    pub funded_at: i64,
    /// Zeroed space for future fields. See module docs.
    pub reserved: [u8; 288],
}

impl Escrow {
    /// Tokens the vault still has to cover.
    pub fn outstanding(&self) -> Result<u64> {
        self.total_amount
            .checked_sub(self.released_amount)
            .and_then(|v| v.checked_sub(self.refunded_amount))
            .ok_or_else(|| error!(crate::error::EscrowError::Overflow))
    }

    pub fn has_developer(&self) -> bool {
        self.developer != Pubkey::default()
    }

    /// Marks the escrow completed once every milestone is released or refunded.
    pub fn complete_if_settled(&mut self) -> Result<()> {
        if self.outstanding()? == 0 {
            self.status = EscrowStatus::Completed;
        }
        Ok(())
    }
}

/// One per milestone: `["gnist", "milestone", escrow, index]`.
#[account]
#[derive(InitSpace)]
pub struct Milestone {
    pub version: u8,
    pub bump: u8,
    pub index: u8,
    pub status: MilestoneStatus,
    pub escrow: Pubkey,
    pub amount: u64,
    pub submitted_at: i64,
    /// When the milestone was released or refunded.
    pub settled_at: i64,
    /// Zeroed space for future fields (e.g. a deliverable hash). See module docs.
    pub reserved: [u8; 188],
}

#[derive(AnchorSerialize, AnchorDeserialize, InitSpace, Clone, Copy, PartialEq, Eq, Debug)]
pub enum EscrowStatus {
    /// Escrow + vault exist, milestones being added. No tokens yet.
    Created,
    /// Vault holds `total_amount`. No developer yet; founder may still refund.
    Funded,
    /// Developer hired. Submit / approve / dispute allowed.
    Active,
    /// Frozen. Founder may refund unsettled milestones, or both parties `resolve`.
    Disputed,
    /// Every milestone has been released or refunded.
    Completed,
    /// Founder withdrew the offer before hiring. Vault returned and closed.
    /// (Appended last: Borsh stores the variant index, so order must never change.)
    Cancelled,
}

#[derive(AnchorSerialize, AnchorDeserialize, InitSpace, Clone, Copy, PartialEq, Eq, Debug)]
pub enum MilestoneStatus {
    Pending,
    Submitted,
    Released,
    Refunded,
}

// Compile-time guarantees that the declared sizes match the real layouts.
// If someone adds a field without shrinking `reserved`, the build fails.
const _: () = assert!(8 + Config::INIT_SPACE == CONFIG_ACCOUNT_SIZE);
const _: () = assert!(8 + Escrow::INIT_SPACE == ESCROW_ACCOUNT_SIZE);
const _: () = assert!(8 + Milestone::INIT_SPACE == MILESTONE_ACCOUNT_SIZE);
