use anchor_lang::prelude::*;
use anchor_spl::token::Mint;

use crate::{constants::*, error::EscrowError, program::GnistEscrow, state::*};

/// Creates the singleton config. Only the program's upgrade authority can call it,
/// so nobody can front-run deployment and install their own fee wallet.
#[derive(Accounts)]
pub struct InitConfig<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,

    #[account(
        init,
        payer = authority,
        space = CONFIG_ACCOUNT_SIZE,
        seeds = [GNIST_SEED, CONFIG_SEED],
        bump
    )]
    pub config: Account<'info, Config>,

    #[account(constraint = program.programdata_address()? == Some(program_data.key()))]
    pub program: Program<'info, GnistEscrow>,

    #[account(
        constraint = program_data.upgrade_authority_address == Some(authority.key())
            @ EscrowError::NotUpgradeAuthority
    )]
    pub program_data: Account<'info, ProgramData>,

    pub mint: Account<'info, Mint>,

    pub system_program: Program<'info, System>,
}

pub fn handle_init_config(ctx: Context<InitConfig>, admin: Pubkey, platform: Pubkey) -> Result<()> {
    require_keys_neq!(admin, Pubkey::default(), EscrowError::InvalidAddress);
    require_keys_neq!(platform, Pubkey::default(), EscrowError::InvalidAddress);

    ctx.accounts.config.set_inner(Config {
        version: ACCOUNT_VERSION,
        bump: ctx.bumps.config,
        admin,
        platform,
        mint: ctx.accounts.mint.key(),
        reserved: [0u8; 22],
    });
    Ok(())
}

/// Lets the admin rotate the fee wallet, the accepted mint for *new* escrows, or
/// the admin key itself. It cannot move tokens or change the 5% fee.
#[derive(Accounts)]
pub struct UpdateConfig<'info> {
    pub admin: Signer<'info>,

    #[account(
        mut,
        seeds = [GNIST_SEED, CONFIG_SEED],
        bump = config.bump,
        has_one = admin @ EscrowError::NotAdmin
    )]
    pub config: Account<'info, Config>,

    pub mint: Account<'info, Mint>,
}

pub fn handle_update_config(
    ctx: Context<UpdateConfig>,
    new_admin: Pubkey,
    new_platform: Pubkey,
) -> Result<()> {
    require_keys_neq!(new_admin, Pubkey::default(), EscrowError::InvalidAddress);
    require_keys_neq!(new_platform, Pubkey::default(), EscrowError::InvalidAddress);

    let config = &mut ctx.accounts.config;
    config.admin = new_admin;
    config.platform = new_platform;
    config.mint = ctx.accounts.mint.key();
    Ok(())
}
