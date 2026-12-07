use anchor_lang::prelude::*;

use crate::{constants::*, error::EscrowError, state::*};

#[derive(Accounts)]
pub struct Hire<'info> {
    pub founder: Signer<'info>,

    #[account(seeds = [GNIST_SEED, CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,

    #[account(
        mut,
        seeds = [GNIST_SEED, ESCROW_SEED, escrow.project_id.as_ref()],
        bump = escrow.bump,
        has_one = founder @ EscrowError::NotFounder,
        constraint = escrow.status == EscrowStatus::Funded @ EscrowError::BadEscrowStatus
    )]
    pub escrow: Account<'info, Escrow>,
}

pub fn handle_hire(ctx: Context<Hire>, developer: Pubkey) -> Result<()> {
    let escrow = &mut ctx.accounts.escrow;
    let escrow_key = escrow.key();
    require!(
        developer != Pubkey::default()
            && developer != escrow.founder
            && developer != escrow_key
            && developer != escrow.vault
            && developer != ctx.accounts.config.platform,
        EscrowError::InvalidDeveloper
    );

    escrow.developer = developer;
    escrow.status = EscrowStatus::Active;
    Ok(())
}
