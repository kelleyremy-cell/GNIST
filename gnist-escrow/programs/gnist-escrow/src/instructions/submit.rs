use anchor_lang::prelude::*;

use crate::{constants::*, error::EscrowError, state::*};

#[derive(Accounts)]
pub struct Submit<'info> {
    pub developer: Signer<'info>,

    #[account(
        seeds = [GNIST_SEED, ESCROW_SEED, escrow.project_id.as_ref()],
        bump = escrow.bump,
        constraint = escrow.has_developer() @ EscrowError::NoDeveloper,
        has_one = developer @ EscrowError::NotDeveloper,
        constraint = escrow.status == EscrowStatus::Active @ EscrowError::BadEscrowStatus
    )]
    pub escrow: Box<Account<'info, Escrow>>,

    #[account(
        mut,
        seeds = [GNIST_SEED, MILESTONE_SEED, escrow.key().as_ref(), &[milestone.index]],
        bump = milestone.bump,
        has_one = escrow @ EscrowError::WrongEscrow,
        constraint = milestone.status == MilestoneStatus::Pending @ EscrowError::BadMilestoneStatus
    )]
    pub milestone: Box<Account<'info, Milestone>>,
}

pub fn handle_submit(ctx: Context<Submit>) -> Result<()> {
    let milestone = &mut ctx.accounts.milestone;
    milestone.status = MilestoneStatus::Submitted;
    milestone.submitted_at = Clock::get()?.unix_timestamp;
    Ok(())
}
