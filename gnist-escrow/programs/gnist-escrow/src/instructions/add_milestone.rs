use anchor_lang::prelude::*;

use crate::{constants::*, error::EscrowError, state::*};

/// Creates one milestone PDA. Must be called for index 0, 1, 2, ... in order.
/// The escrow total is the running sum, so it can never disagree with the milestones.
#[derive(Accounts)]
pub struct AddMilestone<'info> {
    #[account(mut)]
    pub founder: Signer<'info>,

    #[account(
        mut,
        seeds = [GNIST_SEED, ESCROW_SEED, escrow.project_id.as_ref()],
        bump = escrow.bump,
        has_one = founder @ EscrowError::NotFounder,
        constraint = escrow.status == EscrowStatus::Created @ EscrowError::BadEscrowStatus
    )]
    pub escrow: Box<Account<'info, Escrow>>,

    #[account(
        init,
        payer = founder,
        space = MILESTONE_ACCOUNT_SIZE,
        seeds = [GNIST_SEED, MILESTONE_SEED, escrow.key().as_ref(), &[escrow.milestones_added]],
        bump
    )]
    pub milestone: Box<Account<'info, Milestone>>,

    pub system_program: Program<'info, System>,
}

pub fn handle_add_milestone(ctx: Context<AddMilestone>, index: u8, amount: u64) -> Result<()> {
    let escrow = &mut ctx.accounts.escrow;
    require!(index == escrow.milestones_added, EscrowError::BadMilestoneIndex);
    require!(index < escrow.milestone_count, EscrowError::BadMilestoneIndex);
    require!(amount > 0, EscrowError::ZeroAmount);

    escrow.total_amount = escrow
        .total_amount
        .checked_add(amount)
        .ok_or(EscrowError::Overflow)?;
    escrow.milestones_added = escrow
        .milestones_added
        .checked_add(1)
        .ok_or(EscrowError::Overflow)?;

    let escrow_key = escrow.key();
    ctx.accounts.milestone.set_inner(Milestone {
        version: ACCOUNT_VERSION,
        bump: ctx.bumps.milestone,
        index,
        status: MilestoneStatus::Pending,
        escrow: escrow_key,
        amount,
        submitted_at: 0,
        settled_at: 0,
        reserved: [0u8; 188],
    });
    Ok(())
}
