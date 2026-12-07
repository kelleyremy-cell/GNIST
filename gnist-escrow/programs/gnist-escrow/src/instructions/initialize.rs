use anchor_lang::prelude::*;
use anchor_spl::token::{Mint, Token, TokenAccount};

use crate::{constants::*, error::EscrowError, state::*};

/// Creates the escrow PDA and its token vault PDA. Moves no tokens.
#[derive(Accounts)]
#[instruction(project_id: [u8; 32])]
pub struct Initialize<'info> {
    #[account(mut)]
    pub founder: Signer<'info>,

    #[account(seeds = [GNIST_SEED, CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,

    #[account(
        init,
        payer = founder,
        space = ESCROW_ACCOUNT_SIZE,
        seeds = [GNIST_SEED, ESCROW_SEED, project_id.as_ref()],
        bump
    )]
    pub escrow: Box<Account<'info, Escrow>>,

    /// Token account at a PDA address, owned (authority) by the escrow PDA.
    /// No private key exists for either, so only this program can move funds.
    #[account(
        init,
        payer = founder,
        seeds = [GNIST_SEED, VAULT_SEED, escrow.key().as_ref()],
        bump,
        token::mint = mint,
        token::authority = escrow,
        token::token_program = token_program
    )]
    pub vault: Box<Account<'info, TokenAccount>>,

    #[account(address = config.mint @ EscrowError::WrongMint)]
    pub mint: Account<'info, Mint>,

    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

pub fn handle_initialize(
    ctx: Context<Initialize>,
    project_id: [u8; 32],
    milestone_count: u8,
) -> Result<()> {
    require!(
        milestone_count >= 1 && milestone_count <= MAX_MILESTONES,
        EscrowError::BadMilestoneCount
    );

    let now = Clock::get()?.unix_timestamp;
    ctx.accounts.escrow.set_inner(Escrow {
        version: ACCOUNT_VERSION,
        bump: ctx.bumps.escrow,
        vault_bump: ctx.bumps.vault,
        status: EscrowStatus::Created,
        milestone_count,
        milestones_added: 0,
        fee_bps: FEE_BPS,
        founder: ctx.accounts.founder.key(),
        developer: Pubkey::default(),
        mint: ctx.accounts.mint.key(),
        vault: ctx.accounts.vault.key(),
        project_id,
        total_amount: 0,
        released_amount: 0,
        refunded_amount: 0,
        fees_paid: 0,
        created_at: now,
        funded_at: 0,
        reserved: [0u8; 288],
    });
    Ok(())
}
