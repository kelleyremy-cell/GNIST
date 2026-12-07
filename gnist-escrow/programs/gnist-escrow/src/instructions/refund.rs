use anchor_lang::prelude::*;
use anchor_spl::token::{Mint, Token, TokenAccount};

use crate::{constants::*, error::EscrowError, instructions::vault_transfer, state::*};

/// Returns one unsettled milestone's full amount to the founder. Never charges a fee.
/// Allowed before a developer is hired (`Funded`) or while `Disputed`.
#[derive(Accounts)]
pub struct Refund<'info> {
    pub founder: Signer<'info>,

    #[account(
        mut,
        seeds = [GNIST_SEED, ESCROW_SEED, escrow.project_id.as_ref()],
        bump = escrow.bump,
        has_one = founder @ EscrowError::NotFounder,
        constraint = matches!(escrow.status, EscrowStatus::Funded | EscrowStatus::Disputed)
            @ EscrowError::BadEscrowStatus
    )]
    pub escrow: Box<Account<'info, Escrow>>,

    #[account(
        mut,
        seeds = [GNIST_SEED, MILESTONE_SEED, escrow.key().as_ref(), &[milestone.index]],
        bump = milestone.bump,
        has_one = escrow @ EscrowError::WrongEscrow,
        constraint = matches!(milestone.status, MilestoneStatus::Pending | MilestoneStatus::Submitted)
            @ EscrowError::BadMilestoneStatus
    )]
    pub milestone: Box<Account<'info, Milestone>>,

    #[account(address = escrow.mint @ EscrowError::WrongMint)]
    pub mint: Account<'info, Mint>,

    #[account(
        mut,
        seeds = [GNIST_SEED, VAULT_SEED, escrow.key().as_ref()],
        bump = escrow.vault_bump,
        address = escrow.vault
    )]
    pub vault: Box<Account<'info, TokenAccount>>,

    #[account(
        mut,
        token::mint = mint,
        token::authority = founder
    )]
    pub founder_token: Box<Account<'info, TokenAccount>>,

    pub token_program: Program<'info, Token>,
}

pub fn handle_refund(ctx: Context<Refund>) -> Result<()> {
    let amount = ctx.accounts.milestone.amount;

    let escrow = &ctx.accounts.escrow;
    let bump = [escrow.bump];
    let seeds: &[&[u8]] = &[GNIST_SEED, ESCROW_SEED, escrow.project_id.as_ref(), &bump];

    vault_transfer(
        &ctx.accounts.token_program,
        &ctx.accounts.vault,
        &ctx.accounts.mint,
        &ctx.accounts.founder_token,
        escrow,
        &[seeds],
        amount,
        ctx.accounts.mint.decimals,
    )?;

    let milestone = &mut ctx.accounts.milestone;
    milestone.status = MilestoneStatus::Refunded;
    milestone.settled_at = Clock::get()?.unix_timestamp;

    let escrow = &mut ctx.accounts.escrow;
    escrow.refunded_amount = escrow
        .refunded_amount
        .checked_add(amount)
        .ok_or(EscrowError::Overflow)?;
    escrow.complete_if_settled()?;

    ctx.accounts.vault.reload()?;
    require!(
        ctx.accounts.vault.amount >= ctx.accounts.escrow.outstanding()?,
        EscrowError::VaultInsolvent
    );
    Ok(())
}
