use anchor_lang::prelude::*;

use crate::{constants::*, error::EscrowError, state::*};

/// Either party freezes the escrow. Approve and submit stop working.
#[derive(Accounts)]
pub struct Dispute<'info> {
    pub signer: Signer<'info>,

    #[account(
        mut,
        seeds = [GNIST_SEED, ESCROW_SEED, escrow.project_id.as_ref()],
        bump = escrow.bump,
        constraint = escrow.status == EscrowStatus::Active @ EscrowError::BadEscrowStatus
    )]
    pub escrow: Account<'info, Escrow>,
}

pub fn handle_dispute(ctx: Context<Dispute>) -> Result<()> {
    let signer = ctx.accounts.signer.key();
    let escrow = &mut ctx.accounts.escrow;
    let is_founder = signer == escrow.founder;
    let is_developer = escrow.has_developer() && signer == escrow.developer;
    require!(is_founder || is_developer, EscrowError::NotParty);

    escrow.status = EscrowStatus::Disputed;
    Ok(())
}

/// Ends a dispute. Needs BOTH signatures so neither side can unfreeze alone.
#[derive(Accounts)]
pub struct Resolve<'info> {
    pub founder: Signer<'info>,
    pub developer: Signer<'info>,

    #[account(
        mut,
        seeds = [GNIST_SEED, ESCROW_SEED, escrow.project_id.as_ref()],
        bump = escrow.bump,
        has_one = founder @ EscrowError::NotFounder,
        has_one = developer @ EscrowError::NotDeveloper,
        constraint = escrow.status == EscrowStatus::Disputed @ EscrowError::BadEscrowStatus
    )]
    pub escrow: Account<'info, Escrow>,
}

pub fn handle_resolve(ctx: Context<Resolve>) -> Result<()> {
    ctx.accounts.escrow.status = EscrowStatus::Active;
    Ok(())
}
