use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, Token, TokenAccount, TransferChecked};

use crate::{constants::*, error::EscrowError, state::*};

/// Moves `escrow.total_amount` from the founder into the vault PDA.
#[derive(Accounts)]
pub struct Fund<'info> {
    pub founder: Signer<'info>,

    #[account(
        mut,
        seeds = [GNIST_SEED, ESCROW_SEED, escrow.project_id.as_ref()],
        bump = escrow.bump,
        has_one = founder @ EscrowError::NotFounder,
        constraint = escrow.status == EscrowStatus::Created @ EscrowError::BadEscrowStatus
    )]
    pub escrow: Box<Account<'info, Escrow>>,

    #[account(address = escrow.mint @ EscrowError::WrongMint)]
    pub mint: Account<'info, Mint>,

    #[account(
        mut,
        token::mint = mint,
        token::authority = founder
    )]
    pub founder_token: Box<Account<'info, TokenAccount>>,

    #[account(
        mut,
        seeds = [GNIST_SEED, VAULT_SEED, escrow.key().as_ref()],
        bump = escrow.vault_bump,
        address = escrow.vault
    )]
    pub vault: Box<Account<'info, TokenAccount>>,

    pub token_program: Program<'info, Token>,
}

pub fn handle_fund(ctx: Context<Fund>) -> Result<()> {
    let escrow = &ctx.accounts.escrow;
    require!(
        escrow.milestones_added == escrow.milestone_count,
        EscrowError::MilestonesIncomplete
    );
    let amount = escrow.total_amount;
    require!(amount > 0, EscrowError::ZeroAmount);

    token::transfer_checked(
        CpiContext::new(
            ctx.accounts.token_program.key(),
            TransferChecked {
                from: ctx.accounts.founder_token.to_account_info(),
                mint: ctx.accounts.mint.to_account_info(),
                to: ctx.accounts.vault.to_account_info(),
                authority: ctx.accounts.founder.to_account_info(),
            },
        ),
        amount,
        ctx.accounts.mint.decimals,
    )?;

    ctx.accounts.vault.reload()?;
    require!(
        ctx.accounts.vault.amount >= amount,
        EscrowError::VaultInsolvent
    );

    let escrow = &mut ctx.accounts.escrow;
    escrow.status = EscrowStatus::Funded;
    escrow.funded_at = Clock::get()?.unix_timestamp;
    Ok(())
}
