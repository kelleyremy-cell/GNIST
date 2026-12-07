use anchor_lang::prelude::*;

/// Namespace prefix shared by every Gnist PDA. Keeps our addresses from ever
/// colliding with another program's seed scheme.
#[constant]
pub const GNIST_SEED: &[u8] = b"gnist";

/// `["gnist", "config"]` — singleton holding the fee wallet and the accepted mint.
#[constant]
pub const CONFIG_SEED: &[u8] = b"config";

/// `["gnist", "escrow", project_id]`
#[constant]
pub const ESCROW_SEED: &[u8] = b"escrow";

/// `["gnist", "vault", escrow]` — SPL token account whose authority is the escrow PDA.
#[constant]
pub const VAULT_SEED: &[u8] = b"vault";

/// `["gnist", "milestone", escrow, index]`
#[constant]
pub const MILESTONE_SEED: &[u8] = b"milestone";

/// Platform fee, fixed at 5%. No instruction can change it.
#[constant]
pub const FEE_BPS: u16 = 500;

pub const BPS_DENOMINATOR: u128 = 10_000;

/// Upper bound on milestones per escrow. Milestones live in their own PDAs, so
/// this cap never affects the size of the escrow account.
#[constant]
pub const MAX_MILESTONES: u8 = 16;

/// Current on-chain layout version written into every account this program creates.
/// A future program version bumps this when it starts using bytes from `reserved`.
#[constant]
pub const ACCOUNT_VERSION: u8 = 1;

// ---------------------------------------------------------------------------
// Fixed account sizes (discriminator included).
//
// These are deliberately oversized. Each account carries a zeroed `reserved`
// block so new fields can be carved out of it later WITHOUT `realloc`, without
// a migration instruction, and without changing any existing field offset.
// The compile-time asserts in `state.rs` keep these numbers honest.
// ---------------------------------------------------------------------------

/// `Config` account: 8 discriminator + 120 data = 128 bytes.
pub const CONFIG_ACCOUNT_SIZE: usize = 128;

/// `Escrow` account: 8 discriminator + 504 data = 512 bytes.
pub const ESCROW_ACCOUNT_SIZE: usize = 512;

/// `Milestone` account: 8 discriminator + 248 data = 256 bytes.
pub const MILESTONE_ACCOUNT_SIZE: usize = 256;
