use anchor_lang::prelude::*;

#[error_code]
pub enum EscrowError {
    #[msg("Signer is not the founder of this escrow")]
    NotFounder,
    #[msg("Signer is not the hired developer")]
    NotDeveloper,
    #[msg("No developer has been hired yet")]
    NoDeveloper,
    #[msg("Escrow is not in the right status for this action")]
    BadEscrowStatus,
    #[msg("Milestone is not in the right status for this action")]
    BadMilestoneStatus,
    #[msg("Milestone count must be between 1 and 16")]
    BadMilestoneCount,
    #[msg("Milestones must be added in order, starting at index 0")]
    BadMilestoneIndex,
    #[msg("Not every milestone has been added yet")]
    MilestonesIncomplete,
    #[msg("Arithmetic overflow")]
    Overflow,
    #[msg("Amount must be greater than zero")]
    ZeroAmount,
    #[msg("Milestone does not belong to this escrow")]
    WrongEscrow,
    #[msg("Signer is neither the founder nor the developer")]
    NotParty,
    #[msg("Developer address is not allowed")]
    InvalidDeveloper,
    #[msg("Signer is not the config admin")]
    NotAdmin,
    #[msg("Signer is not the program upgrade authority")]
    NotUpgradeAuthority,
    #[msg("Mint is not the mint accepted by Gnist")]
    WrongMint,
    #[msg("Address must not be the default pubkey")]
    InvalidAddress,
    #[msg("Vault balance is lower than the amount still owed")]
    VaultInsolvent,
}
