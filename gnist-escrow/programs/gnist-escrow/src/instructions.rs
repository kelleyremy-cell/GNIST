pub mod add_milestone;
pub mod approve;
pub mod cancel_offer;
pub mod config;
pub mod dispute;
pub mod fund;
pub mod hire;
pub mod initialize;
pub mod refund;
pub mod submit;

pub use add_milestone::*;
pub use approve::*;
pub use cancel_offer::*;
pub use config::*;
pub use dispute::*;
pub use fund::*;
pub use hire::*;
pub use initialize::*;
pub use refund::*;
pub use submit::*;

use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, Token, TokenAccount, TransferChecked};

use crate::state::Escrow;

/// Moves tokens out of the vault, signed by the escrow PDA (seeds + stored bump).
#[allow(clippy::too_many_arguments)]
pub(crate) fn vault_transfer<'info>(
    token_program: &Program<'info, Token>,
    vault: &Account<'info, TokenAccount>,
    mint: &Account<'info, Mint>,
    to: &Account<'info, TokenAccount>,
    escrow: &Account<'info, Escrow>,
    signer_seeds: &[&[&[u8]]],
    amount: u64,
    decimals: u8,
) -> Result<()> {
    token::transfer_checked(
        CpiContext::new_with_signer(
            token_program.key(),
            TransferChecked {
                from: vault.to_account_info(),
                mint: mint.to_account_info(),
                to: to.to_account_info(),
                authority: escrow.to_account_info(),
            },
            signer_seeds,
        ),
        amount,
        decimals,
    )
}
