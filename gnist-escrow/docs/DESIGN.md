# Gnist Milestone Escrow — PDA Program Guide

This guide is the handoff for the **Gnist escrow program**.  
It is a Solana program written in Rust (Anchor). Founders fund a project. Money is locked in a **Program Derived Address (PDA) vault**. Developers get paid per milestone only after the founder approves. The platform takes a **fixed 5%** fee on every release.

Push this to a branch. The person who deploys it only needs to follow the **Deploy** section at the end.

> **As built.** This guide was the original design brief. The program in this repository is the source of truth; for deploying see [DEPLOY.md](DEPLOY.md), for the website see [FRONTEND_INTEGRATION.md](FRONTEND_INTEGRATION.md).
> Where this guide and the code disagree, the code and [`README.md`](../README.md) win.
> Main changes from the sketches below:
> - The fee wallet and the accepted USDC mint live in a `Config` PDA (`["gnist","config"]`) that only the upgrade authority can create. A founder can no longer choose the fee wallet.
> - `initialize(project_id, milestone_count)` creates both the escrow and the vault PDA. The total is summed from `add_milestone` calls, which must come in order 0, 1, 2…
> - New `cancel_offer` (founder, before hiring): full refund, vault closed, status `Cancelled`.
> - New `resolve` (needs both founder and developer) and `update_config` (admin).
> - Accounts have a fixed size with stored bumps, a `version` byte and zeroed `reserved` bytes (Config 128 B, Escrow 512 B, Milestone 256 B), so they never need `realloc` or an upgrade to grow.
> - Escrow `developer` is a `Pubkey` (default = not hired), not `Option<Pubkey>`, to keep field offsets fixed.

---

## 1. What the program does

```text
Founder creates escrow
        ↓
Founder funds the vault PDA (USDC)
        ↓
Founder hires a developer
        ↓
Developer submits a milestone
        ↓
Founder approves
        ↓
Program sends 95% to developer + 5% to platform
```

The vault is a PDA. No private key exists for it. Only this program can move the tokens, and only when the rules pass.

**Fixed rules**

- Fee is always `500` basis points (5%). It is not set per project.
- Only the founder can approve or refund.
- Only the hired developer can submit work.
- Released milestones cannot be reversed.
- Refunds never charge the fee.
- Funds never sit in a Gnist hot wallet.

---

## 2. Stack

| Piece | Choice |
|---|---|
| Language | Rust |
| Framework | Anchor 0.30+ |
| Chain | Solana (devnet first, then mainnet) |
| Token | USDC (SPL). SOL is out of scope for v1. |
| Wallet | Phantom / Solflare for the deployer |

Install (once, on the machine that builds):

```bash
# Rust
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh

# Solana CLI
sh -c "$(curl -sSfL https://release.anza.xyz/stable/install)"

# Anchor
cargo install --git https://github.com/coral-xyz/anchor avm --force
avm install latest
avm use latest

# Node (for tests and the TS client)
node -v   # 18+
```

Confirm:

```bash
solana --version
anchor --version
```

---

## 3. Create the project

```bash
anchor init gnist-escrow --no-git
cd gnist-escrow
```

You will get:

```text

  Anchor.toml
  Cargo.toml
  programs/gnist-escrow/src/lib.rs
  tests/gnist-escrow.ts
```

Set the cluster in `Anchor.toml`:

```toml
[programs.localnet]
gnist_escrow = "GNIST111111111111111111111111111111111111111"

[programs.devnet]
gnist_escrow = "GNIST111111111111111111111111111111111111111"

[provider]
cluster = "devnet"
wallet = "~/.config/solana/id.json"
```

The program id is filled in after the first build (`anchor keys list`).

---

## 4. Account design

Two PDAs per project, plus one per milestone.

```text
Escrow PDA   seeds = ["gnist", "escrow", project_id]
Vault PDA    seeds = ["gnist", "vault",  escrow.key()]
Milestone    seeds = ["gnist", "milestone", escrow.key(), index]
```

`project_id` is a 32-byte value the frontend generates (hash of the project UUID, or a random Pubkey). It must be unique.

### Statuses

```text
Escrow:    Created → Funded → Active → Completed
                              ↘ Disputed

Milestone: Pending → Submitted → Released
                              ↘ Refunded
```

### Layout

```rust
use anchor_lang::prelude::*;

declare_id!("GNIST111111111111111111111111111111111111111"); // replace after build

pub const FEE_BPS: u16 = 500; // 5%
pub const BPS_DENOM: u128 = 10_000;

#[account]
pub struct Escrow {
    pub founder: Pubkey,
    pub developer: Option<Pubkey>,
    pub mint: Pubkey,              // USDC mint
    pub platform: Pubkey,          // fee receiver wallet
    pub project_id: [u8; 32],
    pub total_amount: u64,
    pub released_amount: u64,
    pub fee_bps: u16,              // always 500
    pub milestone_count: u8,
    pub status: EscrowStatus,
    pub bump: u8,
    pub vault_bump: u8,
}

#[account]
pub struct Milestone {
    pub escrow: Pubkey,
    pub index: u8,
    pub amount: u64,
    pub status: MilestoneStatus,
    pub bump: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, PartialEq, Eq)]
pub enum EscrowStatus {
    Created,
    Funded,
    Active,
    Disputed,
    Completed,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, PartialEq, Eq)]
pub enum MilestoneStatus {
    Pending,
    Submitted,
    Released,
    Refunded,
}
```

Space (for `init`):

- `Escrow`: `8 + 32 + 33 + 32 + 32 + 32 + 8 + 8 + 2 + 1 + 1 + 1 + 1` ≈ 191 bytes. Allocate `8 + 200`.
- `Milestone`: `8 + 32 + 1 + 8 + 1 + 1` = 51 bytes. Allocate `8 + 64`.

---

## 5. Instructions

Put this in `programs/gnist-escrow/src/lib.rs`. Split into modules later if it grows.

### 5.1 Initialize

Creates the escrow PDA and the milestone PDAs. Does **not** move tokens yet.

```rust
#[derive(Accounts)]
#[instruction(project_id: [u8; 32], amounts: Vec<u64>)]
pub struct Initialize<'info> {
    #[account(mut)]
    pub founder: Signer<'info>,

    #[account(
        init,
        payer = founder,
        space = 8 + 200,
        seeds = [b"gnist", b"escrow", project_id.as_ref()],
        bump
    )]
    pub escrow: Account<'info, Escrow>,

    pub mint: Account<'info, Mint>,

    /// CHECK: fee wallet, stored only
    pub platform: UncheckedAccount<'info>,

    pub system_program: Program<'info, System>,
}

pub fn initialize(
    ctx: Context<Initialize>,
    project_id: [u8; 32],
    amounts: Vec<u64>,
) -> Result<()> {
    require!(!amounts.is_empty() && amounts.len() <= 16, EscrowError::BadMilestones);

    let total: u64 = amounts.iter().try_fold(0u64, |a, b| a.checked_add(*b)).ok_or(EscrowError::Overflow)?;
    require!(total > 0, EscrowError::ZeroAmount);

    let escrow = &mut ctx.accounts.escrow;
    escrow.founder = ctx.accounts.founder.key();
    escrow.developer = None;
    escrow.mint = ctx.accounts.mint.key();
    escrow.platform = ctx.accounts.platform.key();
    escrow.project_id = project_id;
    escrow.total_amount = total;
    escrow.released_amount = 0;
    escrow.fee_bps = FEE_BPS;
    escrow.milestone_count = amounts.len() as u8;
    escrow.status = EscrowStatus::Created;
    escrow.bump = ctx.bumps.escrow;

    // Milestone accounts are created in a second instruction or via remaining_accounts.
    // See section 5.1b.
    Ok(())
}
```

**5.1b Create each milestone** (call once per milestone, or loop in the client):

```rust
#[derive(Accounts)]
#[instruction(index: u8)]
pub struct AddMilestone<'info> {
    #[account(mut)]
    pub founder: Signer<'info>,

    #[account(
        mut,
        has_one = founder,
        constraint = escrow.status == EscrowStatus::Created
    )]
    pub escrow: Account<'info, Escrow>,

    #[account(
        init,
        payer = founder,
        space = 8 + 64,
        seeds = [b"gnist", b"milestone", escrow.key().as_ref(), &[index]],
        bump
    )]
    pub milestone: Account<'info, Milestone>,

    pub system_program: Program<'info, System>,
}

pub fn add_milestone(ctx: Context<AddMilestone>, index: u8, amount: u64) -> Result<()> {
    require!(index < ctx.accounts.escrow.milestone_count, EscrowError::BadIndex);
    let m = &mut ctx.accounts.milestone;
    m.escrow = ctx.accounts.escrow.key();
    m.index = index;
    m.amount = amount;
    m.status = MilestoneStatus::Pending;
    m.bump = ctx.bumps.milestone;
    Ok(())
}
```

The client must create all milestones before funding, and their amounts must sum to `escrow.total_amount`.

### 5.2 Fund

Transfers USDC from the founder into the vault PDA (a token account owned by the escrow PDA).

```rust
#[derive(Accounts)]
pub struct Fund<'info> {
    #[account(mut)]
    pub founder: Signer<'info>,

    #[account(
        mut,
        has_one = founder,
        has_one = mint,
        constraint = escrow.status == EscrowStatus::Created
    )]
    pub escrow: Account<'info, Escrow>,

    pub mint: Account<'info, Mint>,

    #[account(
        mut,
        constraint = founder_ata.mint == mint.key(),
        constraint = founder_ata.owner == founder.key()
    )]
    pub founder_ata: Account<'info, TokenAccount>,

    #[account(
        init_if_needed,
        payer = founder,
        seeds = [b"gnist", b"vault", escrow.key().as_ref()],
        bump,
        token::mint = mint,
        token::authority = escrow
    )]
    pub vault: Account<'info, TokenAccount>,

    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

pub fn fund(ctx: Context<Fund>) -> Result<()> {
    let amount = ctx.accounts.escrow.total_amount;

    let cpi = CpiContext::new(
        ctx.accounts.token_program.to_account_info(),
        Transfer {
            from: ctx.accounts.founder_ata.to_account_info(),
            to: ctx.accounts.vault.to_account_info(),
            authority: ctx.accounts.founder.to_account_info(),
        },
    );
    token::transfer(cpi, amount)?;

    let escrow = &mut ctx.accounts.escrow;
    escrow.vault_bump = ctx.bumps.vault;
    escrow.status = EscrowStatus::Funded;
    Ok(())
}
```

### 5.3 Hire developer

```rust
pub fn hire(ctx: Context<Hire>, developer: Pubkey) -> Result<()> {
    let escrow = &mut ctx.accounts.escrow;
    require!(escrow.founder == ctx.accounts.founder.key(), EscrowError::NotFounder);
    require!(escrow.status == EscrowStatus::Funded, EscrowError::BadStatus);
    escrow.developer = Some(developer);
    escrow.status = EscrowStatus::Active;
    Ok(())
}
```

### 5.4 Submit milestone

```rust
pub fn submit(ctx: Context<Submit>) -> Result<()> {
    let escrow = &ctx.accounts.escrow;
    let developer = escrow.developer.ok_or(EscrowError::NoDeveloper)?;
    require!(ctx.accounts.developer.key() == developer, EscrowError::NotDeveloper);
    require!(escrow.status == EscrowStatus::Active, EscrowError::BadStatus);

    let m = &mut ctx.accounts.milestone;
    require!(m.status == MilestoneStatus::Pending, EscrowError::BadStatus);
    m.status = MilestoneStatus::Submitted;
    Ok(())
}
```

### 5.5 Approve milestone (the payment)

This is the only instruction that pays out.

```rust
pub fn approve(ctx: Context<Approve>) -> Result<()> {
    let escrow = &mut ctx.accounts.escrow;
    require!(escrow.founder == ctx.accounts.founder.key(), EscrowError::NotFounder);
    require!(escrow.status == EscrowStatus::Active, EscrowError::BadStatus);

    let m = &mut ctx.accounts.milestone;
    require!(m.escrow == escrow.key(), EscrowError::WrongEscrow);
    require!(m.status == MilestoneStatus::Submitted, EscrowError::NotReady);

    let fee = ((m.amount as u128) * (escrow.fee_bps as u128) / BPS_DENOM) as u64;
    let payout = m.amount.checked_sub(fee).ok_or(EscrowError::Overflow)?;

    let seeds = &[
        b"gnist".as_ref(),
        b"escrow".as_ref(),
        escrow.project_id.as_ref(),
        &[escrow.bump],
    ];
    let signer = &[&seeds[..]];

    // 95% to developer
    let cpi_dev = CpiContext::new_with_signer(
        ctx.accounts.token_program.to_account_info(),
        Transfer {
            from: ctx.accounts.vault.to_account_info(),
            to: ctx.accounts.developer_ata.to_account_info(),
            authority: escrow.to_account_info(),
        },
        signer,
    );
    token::transfer(cpi_dev, payout)?;

    // 5% to platform
    let cpi_fee = CpiContext::new_with_signer(
        ctx.accounts.token_program.to_account_info(),
        Transfer {
            from: ctx.accounts.vault.to_account_info(),
            to: ctx.accounts.platform_ata.to_account_info(),
            authority: escrow.to_account_info(),
        },
        signer,
    );
    token::transfer(cpi_fee, fee)?;

    m.status = MilestoneStatus::Released;
    escrow.released_amount = escrow.released_amount.checked_add(m.amount).unwrap();

    if escrow.released_amount == escrow.total_amount {
        escrow.status = EscrowStatus::Completed;
    }
    Ok(())
}
```

The `Approve` accounts struct must include:

- `founder` (signer, must equal `escrow.founder`)
- `escrow` (mut, PDA)
- `milestone` (mut, PDA, `has_one = escrow`)
- `vault` (mut, token account, authority = escrow)
- `developer_ata` (mut)
- `platform_ata` (mut, owner = `escrow.platform`)
- `token_program`

### 5.6 Dispute and refund

```rust
pub fn dispute(ctx: Context<Dispute>) -> Result<()> {
    let escrow = &mut ctx.accounts.escrow;
    let is_founder = ctx.accounts.signer.key() == escrow.founder;
    let is_dev = escrow.developer.map(|d| d == ctx.accounts.signer.key()).unwrap_or(false);
    require!(is_founder || is_dev, EscrowError::NotParty);
    require!(escrow.status == EscrowStatus::Active, EscrowError::BadStatus);
    escrow.status = EscrowStatus::Disputed;
    Ok(())
}

pub fn refund(ctx: Context<Refund>) -> Result<()> {
    let escrow = &mut ctx.accounts.escrow;
    require!(escrow.founder == ctx.accounts.founder.key(), EscrowError::NotFounder);
    // Allow refund if never hired, or if disputed.
    require!(
        escrow.status == EscrowStatus::Funded || escrow.status == EscrowStatus::Disputed,
        EscrowError::BadStatus
    );

    let m = &mut ctx.accounts.milestone;
    require!(
        m.status == MilestoneStatus::Pending || m.status == MilestoneStatus::Submitted,
        EscrowError::AlreadySettled
    );

    // Full amount back to founder. No fee.
    let seeds = &[b"gnist".as_ref(), b"escrow".as_ref(), escrow.project_id.as_ref(), &[escrow.bump]];
    let signer = &[&seeds[..]];

    let cpi = CpiContext::new_with_signer(
        ctx.accounts.token_program.to_account_info(),
        Transfer {
            from: ctx.accounts.vault.to_account_info(),
            to: ctx.accounts.founder_ata.to_account_info(),
            authority: escrow.to_account_info(),
        },
        signer,
    );
    token::transfer(cpi, m.amount)?;

    m.status = MilestoneStatus::Refunded;
    Ok(())
}
```

v1 has no on-chain arbiter. A dispute freezes the escrow. Resolution is either:

- founder calls `refund`, or
- both parties agree off-chain and the founder calls `approve` after the dispute is cleared (add a `resolve` instruction that sets status back to `Active` if you want that path).

### Errors

```rust
#[error_code]
pub enum EscrowError {
    #[msg("Not the founder")]
    NotFounder,
    #[msg("Not the hired developer")]
    NotDeveloper,
    #[msg("No developer hired")]
    NoDeveloper,
    #[msg("Bad status for this action")]
    BadStatus,
    #[msg("Milestone not ready")]
    NotReady,
    #[msg("Bad milestone list")]
    BadMilestones,
    #[msg("Amount overflow")]
    Overflow,
    #[msg("Zero amount")]
    ZeroAmount,
    #[msg("Wrong escrow")]
    WrongEscrow,
    #[msg("Bad index")]
    BadIndex,
    #[msg("Not a party")]
    NotParty,
    #[msg("Already settled")]
    AlreadySettled,
}
```

---

## 6. PDA derivation (client)

TypeScript (same seeds the program uses):

```ts
import { PublicKey } from "@solana/web3.js";

const PROGRAM_ID = new PublicKey("YOUR_PROGRAM_ID");

export function escrowPda(projectId: Buffer) {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("gnist"), Buffer.from("escrow"), projectId],
    PROGRAM_ID
  );
}

export function vaultPda(escrow: PublicKey) {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("gnist"), Buffer.from("vault"), escrow.toBuffer()],
    PROGRAM_ID
  );
}

export function milestonePda(escrow: PublicKey, index: number) {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("gnist"), Buffer.from("milestone"), escrow.toBuffer(), Buffer.from([index])],
    PROGRAM_ID
  );
}
```

`projectId` must be exactly 32 bytes. Example:

```ts
import { createHash } from "crypto";
const projectId = createHash("sha256").update(projectUuid).digest(); // 32 bytes
```

---

## 7. Tests

```bash
anchor test
```

Cover at least:

1. Initialize with 3 milestones that sum to the total.
2. Fund moves USDC into the vault. Founder balance drops by the total.
3. Hire sets the developer.
4. Submit changes milestone status.
5. Approve pays 95% to developer and 5% to platform.
6. A second approve on the same milestone fails.
7. Refund before hire returns 100% to the founder.
8. A non-founder cannot approve.
9. A non-developer cannot submit.

Use the localnet validator that `anchor test` starts. Use a local USDC mint created in the test, not mainnet USDC.

---

## 8. Build

```bash
anchor build
anchor keys list
```

Copy the printed program id into:

- `declare_id!(...)` in `lib.rs`
- `Anchor.toml` under `[programs.devnet]` and `[programs.localnet]`

Then build again so the id is embedded:

```bash
anchor build
```

---

## 9. Deploy (for the other person)

Do this on a machine that has the Solana CLI and a funded wallet.

### 9.1 Wallet

```bash
solana-keygen new -o ~/.config/solana/id.json
solana config set --url devnet
solana config set --keypair ~/.config/solana/id.json
solana airdrop 2
solana balance
```

### 9.2 Deploy to devnet

```bash
cd gnist-escrow
anchor keys sync          # point declare_id!/Anchor.toml at YOUR target/deploy keypair
anchor build
# Reserve ~2x the 426 KB binary so later upgrades never need `solana program extend`.
anchor deploy --provider.cluster devnet -- --max-len 1000000
```

Or, if the IDL/key paths differ:

```bash
solana program deploy \
  target/deploy/gnist_escrow.so \
  --program-id target/deploy/gnist_escrow-keypair.json \
  --max-len 1000000 \
  --url devnet
```

Check the rent for the reserved size first: `solana rent 1000045`.

Then, **from the upgrade-authority wallet**, call `init_config(admin, platform)` once. Pass the
USDC mint as the `mint` account and the ProgramData address as `program_data`. Until this runs,
`initialize` fails because there is no config.

Save these and send them to the frontend team:

- Program id
- IDL file: `target/idl/gnist_escrow.json`
- Cluster: `devnet` or `mainnet-beta`
- USDC mint used (devnet USDC is `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU`)
- Platform fee wallet address

### 9.3 Verify

```bash
solana program show <PROGRAM_ID> --url devnet
```

You should see the program owned by BPFLoader and the upgrade authority set to the deployer wallet.

### 9.4 Mainnet (only after devnet tests pass)

```bash
solana config set --url mainnet-beta
# Fund the deployer wallet with enough SOL for rent + deploy (~3–5 SOL).
anchor deploy --provider.cluster mainnet
```

Mainnet USDC mint: `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`.

After mainnet deploy, consider locking the upgrade authority once the program is stable:

```bash
solana program set-upgrade-authority <PROGRAM_ID> --final --url mainnet-beta
```

Only do this when you are sure. It cannot be undone.

---

## 10. Frontend integration checklist

The app that calls this program must:

1. Generate a 32-byte `project_id` when the founder posts.
2. Derive config, escrow, vault, and milestone PDAs (use `client/gnist-escrow-client.js`, see [FRONTEND_INTEGRATION.md](FRONTEND_INTEGRATION.md)).
3. Call `initialize(project_id, milestone_count)`, then `add_milestone(i, amount)` for i = 0, 1, 2…, then `fund`.
4. On hire, call `hire` with the developer’s wallet. Before hiring, the founder can call `cancel_offer` to withdraw the job and get everything back.
5. Developer calls `submit` per milestone.
6. Founder calls `approve`. The wallet signs. The program moves the tokens.
7. Show the escrow address and the vault balance so users can verify on Solscan.

The frontend never holds the funds. It only sends instructions.

---

## 11. Security notes for the reviewer

- Fee is a constant (`FEE_BPS = 500`). No instruction can change it.
- Vault authority is the escrow PDA, not a user.
- Every token move uses a PDA signer seed that includes `project_id` and the bump.
- `approve` checks founder, status, and milestone status before any transfer.
- Amounts use `checked_add` / `checked_sub`.
- Milestone count is capped at 16.
- No admin key can drain the vault. Only founder approve or founder refund can move funds.
- Upgrade authority stays with the deployer until explicitly locked.

---

## 12. What to commit

```text
programs/gnist-escrow/src/**          (lib, constants, error, state, instructions/*)
programs/gnist-escrow/tests/test_escrow.rs   (LiteSVM, run with `cargo test`)
programs/gnist-escrow/Cargo.toml
Anchor.toml, Cargo.toml, Cargo.lock, rust-toolchain.toml
README.md
```

Do **not** commit:

- `target/`
- `node_modules/`
- `~/.config/solana/id.json` or any keypair
- `.env` with private keys

---

## 13. Handoff note

Branch: `feat/escrow-pda`  
Deployer: follow sections 8 and 9.  
After deploy, paste the program id and IDL path in the PR.  
Frontend wires the seeds from section 6. No other changes to the payment rules.
