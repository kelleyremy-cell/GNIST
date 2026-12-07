# Gnist Smart Contract

Solana program (Anchor 1.2.2) for **Gnist milestone escrow**, plus a zero-dependency
JavaScript client for the GNIST website.

A founder locks USDC in a **vault PDA**. The hired developer is paid per milestone when the
founder approves: **95% to the developer, a fixed 5% to the platform**. Before hiring
anyone, the founder can **cancel the offer** and get everything back.

## Live on devnet

| | |
|---|---|
| Program id | `Hw53K54mLDp6CWGE91vqyNFJ1gc4zgagW6nXwSUsAKGP` |
| Cluster | devnet |
| Config PDA | `CcYnkyWFhgk2mKsnrtN37vMyfWeyZ3ezjeJ9hpCrPAdG` |
| Accepted mint | devnet USDC `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU` |
| Fee (platform) wallet | `AvHEx4w8tswf15fhWTZGavmyf4Z5x981iRuvxC1rEKxi` |
| Upgrade authority / admin | `AvHEx4w8tswf15fhWTZGavmyf4Z5x981iRuvxC1rEKxi` |
| Program space reserved | 1,000,000 bytes (SBPF v3 binary ≈ 363 KB) |

Explorer: https://explorer.solana.com/address/Hw53K54mLDp6CWGE91vqyNFJ1gc4zgagW6nXwSUsAKGP?cluster=devnet

Not deployed to mainnet. **Not audited.**

## Start here

| You want to… | Read |
|---|---|
| Build the website / frontend on this program | [docs/FRONTEND_INTEGRATION.md](docs/FRONTEND_INTEGRATION.md) |
| Deploy or upgrade the program (devnet → mainnet) | [docs/DEPLOY.md](docs/DEPLOY.md) |
| Understand the original design brief | [docs/DESIGN.md](docs/DESIGN.md) |
| See what is live on devnet, how the PDAs were verified, and test with devnet USDC | [docs/DEVNET_TESTING.md](docs/DEVNET_TESTING.md) |

## Repository layout

```text
programs/gnist-escrow/src/        Anchor program (lib, state, constants, error, instructions/*)
programs/gnist-escrow/tests/      17 LiteSVM tests (run against the compiled .so)
client/gnist-escrow-client.js     Browser + Node client, zero dependencies (PDAs, all instructions, decoders, wallet sending)
client/node-signer.mjs            Node-only keypair signing for scripts/tests
client/test/                      Client unit tests + local end-to-end test
idl/                              Anchor IDL (JSON) + TypeScript types
scripts/init-config.mjs           One-time post-deploy Config setup (dry run by default)
docs/                             Frontend, deploy and design guides
```

## Quick start

```bash
avm install 1.2.2 && avm use 1.2.2
cargo build-sbf --install-only --tools-version v1.57    # SBPF v3 toolchain
NO_DNA=1 anchor build                                   # -> target/deploy/gnist_escrow.so (SBPF v3)
cargo test                                              # program tests
node --test client/test/client.test.mjs                 # client tests (offline)
```

Toolchain: Rust 1.99.1 (pinned), Anchor 1.2.2, platform-tools v1.57, Node 22+.

## Accounts (PDAs)

| Account | Seeds | Size (bytes) | Bump stored in |
|---|---|---|---|
| Config | `["gnist", "config"]` | 128 | `config.bump` |
| Escrow | `["gnist", "escrow", project_id]` | 512 | `escrow.bump` |
| Vault (SPL token account, authority = escrow PDA) | `["gnist", "vault", escrow]` | 165 | `escrow.vault_bump` |
| Milestone | `["gnist", "milestone", escrow, index_u8]` | 256 | `milestone.bump` |

Every PDA is created with Anchor's `bump` constraint, so the canonical bump is found once and
stored. Later instructions re-derive the PDA with `bump = account.bump`. The escrow PDA signs
vault transfers with `["gnist", "escrow", project_id, [bump]]`.

### No upgrade needed for more space

- **Account sizes are fixed for good.** Fields are fixed-size only (no `Vec`, `String` or
  `Option`), so every field sits at a permanent byte offset. Each account has a `version` byte
  and zeroed `reserved` bytes (Config 22, Escrow 288, Milestone 188). A future version adds a
  field by taking bytes from `reserved`, so no `realloc` or migration is needed. Compile-time
  asserts stop the build if a size drifts.
- **The program binary has room to grow.** 1,000,000 bytes are reserved on-chain, about 2.7×
  the current binary, so upgrades don't need `solana program extend`.

## Instructions

| Instruction | Signer | Allowed when | Effect |
|---|---|---|---|
| `init_config(admin, platform)` | program upgrade authority | once | Sets the fee wallet and the accepted mint |
| `update_config(new_admin, new_platform)` | config admin | any time | Rotates the fee wallet, the mint for new escrows, or the admin. Cannot move funds or change the fee |
| `initialize(project_id, milestone_count)` | founder | — | Creates the escrow and vault PDAs (1–16 milestones) |
| `add_milestone(index, amount)` | founder | `Created` | Indexes go 0, 1, 2… in order; the total is the running sum |
| `fund()` | founder | `Created`, all milestones added | Moves the total into the vault → `Funded` |
| `cancel_offer()` | founder | `Created` / `Funded` (nobody hired) | Full refund with no fee; closes the vault (rent back to the founder) → `Cancelled` |
| `hire(developer)` | founder | `Funded` | → `Active` |
| `submit()` | developer | `Active`, milestone `Pending` | → `Submitted` |
| `approve()` | founder | `Active`, milestone `Submitted` | 95% developer / 5% platform → `Released` |
| `dispute()` | founder or developer | `Active` | → `Disputed` (freezes submit/approve) |
| `resolve()` | founder **and** developer | `Disputed` | → `Active` |
| `refund()` | founder | `Funded` / `Disputed`, milestone unsettled | Milestone amount back to the founder, no fee → `Refunded` |

The escrow becomes `Completed` when every milestone is released or refunded.

## Security notes

- The fee is a constant (500 bps). No instruction can change it.
- The fee wallet and mint come from the `Config` PDA, which only the upgrade authority can
  create, so founders can't redirect the fee.
- Only the escrow PDA can move vault funds, and only through `approve`, `refund` or `cancel_offer`.
- Checked math everywhere, plus a vault-solvency check after every payout.
- All token transfers use `transfer_checked` on the legacy SPL Token program (USDC).
- Never commit `target/` (it holds the program keypair) or any wallet keypair.
