use anchor_lang::prelude::*;
use anchor_spl::token::{Mint, Token, TokenAccount};

use crate::{constants::*, error::EscrowError, instructions::vault_transfer, state::*};

/// The only instruction that pays the developer: 95% to the developer, 5% to the platform.
#[derive(Accounts)]
pub struct Approve<'info> {
    pub founder: Signer<'info>,

    #[account(seeds = [GNIST_SEED, CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,

    #[account(
        mut,
        seeds = [GNIST_SEED, ESCROW_SEED, escrow.project_id.as_ref()],
        bump = escrow.bump,
        has_one = founder @ EscrowError::NotFounder,
        constraint = escrow.status == EscrowStatus::Active @ EscrowError::BadEscrowStatus
    )]
    pub escrow: Box<Account<'info, Escrow>>,

    #[account(
        mut,
        seeds = [GNIST_SEED, MILESTONE_SEED, escrow.key().as_ref(), &[milestone.index]],
        bump = milestone.bump,
        has_one = escrow @ EscrowError::WrongEscrow,
        constraint = milestone.status == MilestoneStatus::Submitted @ EscrowError::BadMilestoneStatus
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
        token::authority = escrow.developer
    )]
    pub developer_token: Box<Account<'info, TokenAccount>>,

    #[account(
        mut,
        token::mint = mint,
        token::authority = config.platform
    )]
    pub platform_token: Box<Account<'info, TokenAccount>>,

    pub token_program: Program<'info, Token>,
}

/// Fee in token base units, rounded down (rounding favours the developer).
pub fn platform_fee(amount: u64) -> Result<u64> {
    let fee = (amount as u128)
        .checked_mul(FEE_BPS as u128)
        .ok_or(EscrowError::Overflow)?
        / BPS_DENOMINATOR;
    u64::try_from(fee).map_err(|_| error!(EscrowError::Overflow))
}

pub fn handle_approve(ctx: Context<Approve>) -> Result<()> {
    let amount = ctx.accounts.milestone.amount;
    let fee = platform_fee(amount)?;
    let payout = amount.checked_sub(fee).ok_or(EscrowError::Overflow)?;

    let escrow = &ctx.accounts.escrow;
    let bump = [escrow.bump];
    let seeds: &[&[u8]] = &[GNIST_SEED, ESCROW_SEED, escrow.project_id.as_ref(), &bump];
    let signer = &[seeds];
    let decimals = ctx.accounts.mint.decimals;

    vault_transfer(
        &ctx.accounts.token_program,
        &ctx.accounts.vault,
        &ctx.accounts.mint,
        &ctx.accounts.developer_token,
        escrow,
        signer,
        payout,
        decimals,
    )?;
    if fee > 0 {
        vault_transfer(
            &ctx.accounts.token_program,
            &ctx.accounts.vault,
            &ctx.accounts.mint,
            &ctx.accounts.platform_token,
            escrow,
            signer,
            fee,
            decimals,
        )?;
    }

    let now = Clock::get()?.unix_timestamp;
    let milestone = &mut ctx.accounts.milestone;
    milestone.status = MilestoneStatus::Released;
    milestone.settled_at = now;

    let escrow = &mut ctx.accounts.escrow;
    escrow.released_amount = escrow
        .released_amount
        .checked_add(amount)
        .ok_or(EscrowError::Overflow)?;
    escrow.fees_paid = escrow.fees_paid.checked_add(fee).ok_or(EscrowError::Overflow)?;
    escrow.complete_if_settled()?;

    ctx.accounts.vault.reload()?;
    require!(
        ctx.accounts.vault.amount >= ctx.accounts.escrow.outstanding()?,
        EscrowError::VaultInsolvent
    );
    Ok(())
}
