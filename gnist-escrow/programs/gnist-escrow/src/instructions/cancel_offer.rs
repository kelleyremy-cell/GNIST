use anchor_lang::prelude::*;
use anchor_spl::token::{self, CloseAccount, Mint, Token, TokenAccount};

use crate::{constants::*, error::EscrowError, instructions::vault_transfer, state::*};

/// Founder withdraws the offer before anyone is hired.
///
/// - Allowed while `Created` (not funded yet) or `Funded` (funded, nobody hired).
/// - Sends the whole vault balance back to the founder. No fee.
/// - Closes the vault token account and returns its rent to the founder.
/// - The escrow PDA stays as a `Cancelled` record so the `project_id` can't be
///   silently reused and indexers keep the history.
#[derive(Accounts)]
pub struct CancelOffer<'info> {
    #[account(mut)]
    pub founder: Signer<'info>,

    #[account(
        mut,
        seeds = [GNIST_SEED, ESCROW_SEED, escrow.project_id.as_ref()],
        bump = escrow.bump,
        has_one = founder @ EscrowError::NotFounder,
        constraint = matches!(escrow.status, EscrowStatus::Created | EscrowStatus::Funded)
            @ EscrowError::BadEscrowStatus,
        constraint = !escrow.has_developer() @ EscrowError::BadEscrowStatus
    )]
    pub escrow: Box<Account<'info, Escrow>>,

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

pub fn handle_cancel_offer(ctx: Context<CancelOffer>) -> Result<()> {
    let escrow = &ctx.accounts.escrow;
    let bump = [escrow.bump];
    let seeds: &[&[u8]] = &[GNIST_SEED, ESCROW_SEED, escrow.project_id.as_ref(), &bump];
    let signer = &[seeds];

    // Return everything in the vault (the funded total plus any stray deposits).
    let balance = ctx.accounts.vault.amount;
    if balance > 0 {
        vault_transfer(
            &ctx.accounts.token_program,
            &ctx.accounts.vault,
            &ctx.accounts.mint,
            &ctx.accounts.founder_token,
            escrow,
            signer,
            balance,
            ctx.accounts.mint.decimals,
        )?;
    }

    // Close the now-empty vault; rent lamports go back to the founder.
    token::close_account(CpiContext::new_with_signer(
        ctx.accounts.token_program.key(),
        CloseAccount {
            account: ctx.accounts.vault.to_account_info(),
            destination: ctx.accounts.founder.to_account_info(),
            authority: ctx.accounts.escrow.to_account_info(),
        },
        signer,
    ))?;

    let escrow = &mut ctx.accounts.escrow;
    // Only funded money counts as refunded; an unfunded offer refunds nothing.
    if escrow.status == EscrowStatus::Funded {
        let outstanding = escrow.outstanding()?;
        escrow.refunded_amount = escrow
            .refunded_amount
            .checked_add(outstanding)
            .ok_or(EscrowError::Overflow)?;
    }
    escrow.status = EscrowStatus::Cancelled;
    Ok(())
}
