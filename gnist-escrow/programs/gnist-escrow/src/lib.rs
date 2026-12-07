//! Gnist milestone escrow.
//!
//! Founders lock USDC in a vault PDA. The hired developer is paid per milestone only
//! when the founder approves: 95% to the developer, a fixed 5% to the platform.
//! See `docs/GNIST_PDA_ESCROW.md` for the full guide.

pub mod constants;
pub mod error;
pub mod instructions;
pub mod state;

use anchor_lang::prelude::*;

pub use constants::*;
pub use instructions::*;
pub use state::*;

declare_id!("Hw53K54mLDp6CWGE91vqyNFJ1gc4zgagW6nXwSUsAKGP");

#[program]
pub mod gnist_escrow {
    use super::*;

    /// One-time setup by the program upgrade authority: fee wallet + accepted mint.
    pub fn init_config(ctx: Context<InitConfig>, admin: Pubkey, platform: Pubkey) -> Result<()> {
        instructions::config::handle_init_config(ctx, admin, platform)
    }

    /// Admin rotates the fee wallet / accepted mint / admin key. Cannot move funds.
    pub fn update_config(
        ctx: Context<UpdateConfig>,
        new_admin: Pubkey,
        new_platform: Pubkey,
    ) -> Result<()> {
        instructions::config::handle_update_config(ctx, new_admin, new_platform)
    }

    /// Founder creates the escrow PDA and its vault PDA.
    pub fn initialize(
        ctx: Context<Initialize>,
        project_id: [u8; 32],
        milestone_count: u8,
    ) -> Result<()> {
        instructions::initialize::handle_initialize(ctx, project_id, milestone_count)
    }

    /// Founder adds milestone `index` (0, 1, 2, ... in order).
    pub fn add_milestone(ctx: Context<AddMilestone>, index: u8, amount: u64) -> Result<()> {
        instructions::add_milestone::handle_add_milestone(ctx, index, amount)
    }

    /// Founder moves the full total into the vault.
    pub fn fund(ctx: Context<Fund>) -> Result<()> {
        instructions::fund::handle_fund(ctx)
    }

    /// Founder withdraws the offer before hiring: full refund, vault closed, no fee.
    pub fn cancel_offer(ctx: Context<CancelOffer>) -> Result<()> {
        instructions::cancel_offer::handle_cancel_offer(ctx)
    }

    /// Founder hires a developer.
    pub fn hire(ctx: Context<Hire>, developer: Pubkey) -> Result<()> {
        instructions::hire::handle_hire(ctx, developer)
    }

    /// Developer marks a milestone as delivered.
    pub fn submit(ctx: Context<Submit>) -> Result<()> {
        instructions::submit::handle_submit(ctx)
    }

    /// Founder approves a submitted milestone: 95% developer, 5% platform.
    pub fn approve(ctx: Context<Approve>) -> Result<()> {
        instructions::approve::handle_approve(ctx)
    }

    /// Founder or developer freezes the escrow.
    pub fn dispute(ctx: Context<Dispute>) -> Result<()> {
        instructions::dispute::handle_dispute(ctx)
    }

    /// Founder and developer together unfreeze the escrow.
    pub fn resolve(ctx: Context<Resolve>) -> Result<()> {
        instructions::dispute::handle_resolve(ctx)
    }

    /// Founder takes back an unsettled milestone (no fee).
    pub fn refund(ctx: Context<Refund>) -> Result<()> {
        instructions::refund::handle_refund(ctx)
    }
}
