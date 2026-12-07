# gnist-escrow

Anchor 1.1.2 program for Gnist milestone escrow. A founder locks USDC in a **vault PDA**.
The hired developer is paid per milestone when the founder approves:
**95% to the developer, a fixed 5% to the platform**.

The design guide is [`../docs/GNIST_PDA_ESCROW.md`](../docs/GNIST_PDA_ESCROW.md). This README
describes what was actually built, which differs from the guide in a few places (listed below).

## Quick start

```bash
cd gnist-escrow
NO_DNA=1 anchor build        # builds target/deploy/gnist_escrow.so + target/idl/gnist_escrow.json
cargo test                   # 17 LiteSVM tests against the compiled .so
```

Toolchain used: Rust 1.89 (pinned in `rust-toolchain.toml`), Solana CLI 3.1.x, Anchor CLI 1.1.2.

## Accounts (PDAs)

| Account | Seeds | Size (bytes) | Bump stored in |
|---|---|---|---|
| Config | `["gnist", "config"]` | 128 | `config.bump` |
| Escrow | `["gnist", "escrow", project_id]` | 512 | `escrow.bump` |
| Vault (SPL token account, authority = escrow PDA) | `["gnist", "vault", escrow]` | 165 | `escrow.vault_bump` |
| Milestone | `["gnist", "milestone", escrow, index_u8]` | 256 | `milestone.bump` |

**Bumps.** Every PDA is created with Anchor's `bump` constraint, so the canonical bump is
found once at `init` and stored in the account. Every later instruction re-derives the PDA
with `bump = <account>.bump`, which is cheaper and only accepts the canonical address. The
escrow PDA signs vault transfers with `["gnist", "escrow", project_id, [escrow.bump]]`.

### Account sizes never need to grow

The account sizes are chosen so no future version needs `realloc`, a migration instruction,
or a program upgrade just to make room:

- **Fixed-size fields only.** No `Vec`, `String` or `Option`. An unset developer is
  `Pubkey::default()`, not `Option<Pubkey>`, because an `Option` changes length with its
  value and shifts every later field. As a result, every field sits at a fixed byte offset,
  so `getProgramAccounts` + `memcmp` filters stay valid forever.
- **Reserved bytes.** Config has 22, Escrow 288 and Milestone 188 zeroed `reserved` bytes.
  A future version adds a field by taking bytes from the front of `reserved` and shrinking
  it by the same amount. Old accounts read the new field as `0`.
- **`version: u8`** in every account records which layout wrote it.
- **Compile-time size checks** in `state.rs` stop the build if anyone adds a field without
  shrinking `reserved`.
- **Enums only grow at the end.** `Cancelled` was appended after `Completed` for this reason.
- **Milestones are separate PDAs**, so adding milestones never changes the escrow's size.

### Program binary room (deploy-time)

The `.so` is about 426 KB. Reserve extra ProgramData space on the **first** deploy so later,
larger upgrades never need `solana program extend`:

```bash
anchor deploy --provider.cluster devnet -- --max-len 1000000
```

Check the rent cost first with `solana rent 1000045` (the 45 extra bytes are ProgramData's
header).

## Instructions

| Instruction | Signer | Allowed when | Effect |
|---|---|---|---|
| `init_config(admin, platform)` | program **upgrade authority** | once | Sets the fee wallet and the accepted mint (USDC) |
| `update_config(new_admin, new_platform)` | config admin | any time | Changes the fee wallet, the mint for new escrows, or the admin. Cannot move funds or change the fee |
| `initialize(project_id, milestone_count)` | founder | — | Creates the escrow + vault PDAs. `milestone_count` is 1–16 |
| `add_milestone(index, amount)` | founder | `Created` | Indexes must go 0, 1, 2… in order. The total is the running sum |
| `fund()` | founder | `Created`, all milestones added | Moves the total into the vault → `Funded` |
| **`cancel_offer()`** | founder | `Created` or `Funded` (nobody hired) | Returns the whole vault balance (no fee), closes the vault so the founder gets its rent back → `Cancelled` |
| `hire(developer)` | founder | `Funded` | → `Active` |
| `submit()` | developer | `Active`, milestone `Pending` | → milestone `Submitted` |
| `approve()` | founder | `Active`, milestone `Submitted` | 95% to developer, 5% to `config.platform` → `Released` |
| `dispute()` | founder or developer | `Active` | → `Disputed` (freezes submit and approve) |
| `resolve()` | founder **and** developer | `Disputed` | → `Active` |
| `refund()` | founder | `Funded` or `Disputed`, milestone unsettled | Milestone amount back to the founder, no fee → `Refunded` |

The escrow becomes `Completed` when every milestone is released or refunded.

## Differences from the design guide

1. **Fee wallet and mint live in a `Config` PDA**, not in a founder-supplied `platform`
   account. In the guide, a founder could pass their own wallet as `platform` and skip the 5%
   fee, or fund with a worthless mint. Only the program's upgrade authority can create the
   config.
2. **`initialize` takes `milestone_count`, not `amounts: Vec<u64>`.** The total is summed
   from `add_milestone` calls, so it can never disagree with the milestones. `fund` refuses
   until every milestone exists.
3. **The vault is created in `initialize` with `init`**, not with `init_if_needed` in `fund`,
   which avoids reinitialization risks.
4. **Escrow `developer` is a plain `Pubkey`** (default = none), as explained above.
5. **Added:** `cancel_offer`, `resolve` (needs both signatures), `update_config`, timestamps,
   `refunded_amount` and `fees_paid` counters, and a vault-solvency check after every payout.
6. **`transfer_checked`** is used for all token moves, with the legacy SPL Token program only
   (USDC). Token-2022 mints are not accepted.

## Client PDA derivation (TypeScript, @solana/kit)

```ts
import { getProgramDerivedAddress, getAddressEncoder, type Address } from "@solana/kit";

const PROGRAM_ID = "Hw53K54mLDp6CWGE91vqyNFJ1gc4zgagW6nXwSUsAKGP" as Address; // replace after deploy
const enc = new TextEncoder();
const addr = getAddressEncoder();

export const configPda = () =>
  getProgramDerivedAddress({ programAddress: PROGRAM_ID, seeds: [enc.encode("gnist"), enc.encode("config")] });

export const escrowPda = (projectId: Uint8Array /* 32 bytes */) =>
  getProgramDerivedAddress({ programAddress: PROGRAM_ID, seeds: [enc.encode("gnist"), enc.encode("escrow"), projectId] });

export const vaultPda = (escrow: Address) =>
  getProgramDerivedAddress({ programAddress: PROGRAM_ID, seeds: [enc.encode("gnist"), enc.encode("vault"), addr.encode(escrow)] });

export const milestonePda = (escrow: Address, index: number) =>
  getProgramDerivedAddress({
    programAddress: PROGRAM_ID,
    seeds: [enc.encode("gnist"), enc.encode("milestone"), addr.encode(escrow), new Uint8Array([index])],
  });
```

Each call returns `[address, bump]`. The bump matches the one stored on-chain.

## Deploy (summary)

1. `anchor keys sync` (uses your own `target/deploy/gnist_escrow-keypair.json`), then `anchor build`.
2. `anchor deploy --provider.cluster devnet -- --max-len 1000000`
3. From the upgrade-authority wallet, call `init_config(admin, platform)` once, passing the USDC mint
   (devnet `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU`, mainnet
   `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`).
4. Give the frontend team the program id, `target/idl/gnist_escrow.json`, the cluster, the mint and
   the platform wallet. The platform wallet needs a USDC token account to receive fees.

Never commit `target/` (it holds the program keypair) or any wallet keypair.
