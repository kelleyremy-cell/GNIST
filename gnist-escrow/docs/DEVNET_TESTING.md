# Devnet status, PDA verification and testing

What is deployed on devnet, how we know the PDAs are correct, what the escrow does, and how
to test it with devnet (test) money.

## Deployment

| | |
|---|---|
| Program id | `Hw53K54mLDp6CWGE91vqyNFJ1gc4zgagW6nXwSUsAKGP` |
| Cluster | devnet |
| Binary | SBPF v3, about 363 KB, with **1,000,000 bytes** of program space reserved |
| Upgrade authority / admin | `AvHEx4w8tswf15fhWTZGavmyf4Z5x981iRuvxC1rEKxi` |
| Config PDA | `CcYnkyWFhgk2mKsnrtN37vMyfWeyZ3ezjeJ9hpCrPAdG` (bump 252) |
| Fee (platform) wallet | `AvHEx4w8tswf15fhWTZGavmyf4Z5x981iRuvxC1rEKxi` |
| Accepted mint | devnet USDC `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU` |

Explorer: https://explorer.solana.com/address/Hw53K54mLDp6CWGE91vqyNFJ1gc4zgagW6nXwSUsAKGP?cluster=devnet

Not deployed to mainnet. **Not audited.**

## How we know the PDAs are correct

| Check | Result |
|---|---|
| Live Config on devnet | Sits at `CcYnkyWF…AdG`, exactly where `solana find-program-derived-address <PROGRAM_ID> string:gnist string:config` derives it independently, and is owned by the program |
| Stored bumps | Config stores bump `252`, the canonical one. Program tests check that every escrow, vault and milestone stores its canonical bump too |
| JavaScript client vs Solana CLI | Config, escrow, vault, milestone, ProgramData and token-account addresses all match the CLI (`client/test/client.test.mjs`) |
| Wrong accounts rejected | Every instruction re-derives each PDA from its seeds and stored bump (`bump = account.bump`), so a substituted account is refused. Tests cover a wrong fee account, a wrong mint, and strangers acting |
| Tests | 17 program tests (LiteSVM) pass on the deployed SBPF v3 binary; 8 client tests pass |

Check it yourself:

```bash
solana find-program-derived-address Hw53K54mLDp6CWGE91vqyNFJ1gc4zgagW6nXwSUsAKGP string:gnist string:config
solana account CcYnkyWFhgk2mKsnrtN37vMyfWeyZ3ezjeJ9hpCrPAdG --url devnet      # Owner = the program id
solana program show Hw53K54mLDp6CWGE91vqyNFJ1gc4zgagW6nXwSUsAKGP --url devnet  # Data Length 1000000
```

## The PDAs

| PDA | Seeds | Size | What it does |
|---|---|---|---|
| **Config** | `"gnist", "config"` | 128 B | Fee wallet and accepted USDC mint. Only the program's upgrade authority can create it |
| **Escrow** | `"gnist", "escrow", project_id` | 512 B | One per job: founder, developer, amounts, status, timestamps |
| **Vault** | `"gnist", "vault", escrow` | 165 B | USDC token account controlled by the Escrow PDA. No private key exists, so only the program can move the money |
| **Milestone** | `"gnist", "milestone", escrow, index` | 256 B | One per milestone: amount and status |

Each PDA's canonical bump is found once when the account is created, then stored in the
account and reused. The Escrow PDA signs vault transfers with
`["gnist", "escrow", project_id, [bump]]`.

## Features

- **Funds locked in the program.** The founder's USDC sits in the vault PDA, never in a
  Gnist or personal wallet.
- **95/5 split on approval.** The developer gets 95% and the platform 5%. The 5% is a
  constant in the code that no instruction can change.
- **Cancel offer.** Before anyone is hired, the founder gets 100% back. The vault is closed,
  its rent goes back to the founder, and the escrow is marked `Cancelled`.
- **Refunds.** Before hiring, or during a dispute, the founder can take back any unpaid
  milestone. Refunds never charge a fee.
- **Disputes.** Either party can freeze the job. Unfreezing (`resolve`) needs both the
  founder and developer signatures.
- **Founder can't skip the fee.** The fee wallet comes from the Config PDA, not from the
  founder.
- **Up to 16 milestones.** They must be added in order (0, 1, 2…), and the total always
  equals their sum.
- **No upgrade needed for more space.** Accounts have fixed sizes with zeroed `reserved`
  bytes and a `version` byte, so new fields fit without `realloc`. The program has 1 MB
  reserved for larger future versions.
- **Safety checks.** Checked math everywhere, `transfer_checked` on every token transfer,
  and a vault-solvency check after every payout.

### Lifecycle

```text
initialize → add_milestone ×N → fund ─┬─→ cancel_offer ............... Cancelled (100% back)
                                      ├─→ refund (per milestone) ..... founder repaid
                                      └─→ hire → Active
                                               ├─ submit → approve ... 95% dev / 5% platform
                                               └─ dispute → Disputed ─┬─ refund
                                                                      └─ resolve (both sign) → Active
All milestones released/refunded → Completed
```

## Testing with devnet money

The script `scripts/devnet-smoke.mjs` runs the real flows against the live devnet program.
It is a **dry run by default**.

### 1. Get devnet USDC (free)

Go to **https://faucet.circle.com**, choose **USDC** and network **Solana Devnet**, and paste
the founder wallet address. The founder wallet is whatever `solana address` prints for
`~/.config/solana/id.json`. It also needs a little devnet SOL for fees (`solana airdrop 1 --url devnet`).

### 2. Preview (sends nothing)

```bash
cd gnist-escrow          # or the repo root if you cloned Gnist-Smart-Contract
node scripts/devnet-smoke.mjs
```

This prints the founder's SOL and USDC balances, a throwaway developer wallet, the fee
wallet, and the plan. If USDC is short, it tells you where to get more.

### 3. Run for real

```bash
node scripts/devnet-smoke.mjs --yes                 # 1 USDC per milestone
node scripts/devnet-smoke.mjs --yes --amount 0.5    # smaller amounts
```

**Flow A: pay a developer**

1. Post a job with 2 milestones and fund it, all in one transaction.
2. Hire a throwaway developer wallet. The script gives it 0.02 SOL for fees.
3. The developer submits each milestone, and the founder approves it.

Expected with `--amount 1`: developer **+1.9 USDC**, fee wallet **+0.1 USDC**, status
`Completed`, vault empty.

**Flow B: cancel an offer**

1. Post a funded 1-milestone job.
2. Cancel the offer.

Expected: the founder's USDC change is **0**, the vault account is closed, and the status is
`Cancelled`.

Every step prints a Solana Explorer link, so you can inspect the transaction, the escrow and
the vault on devnet.

**Cost:** flow A sends 1.9 USDC to the throwaway developer. The 0.1 USDC fee goes to the fee
wallet, which on this deployment is the founder's own wallet. Flow B costs only network fees.

The throwaway developer key is saved to `devnet-developer-keypair.json`, which is gitignored
and devnet only. Delete it when you are done.

### Other ways to test

| What | Command | Network |
|---|---|---|
| Program tests (17) | `cargo test` (after `anchor build`) | in-process LiteSVM |
| Client tests (8) | `node --test client/test/client.test.mjs` | offline |
| Full local flow | `node client/test/e2e.localnet.mjs` | local validator (needs an Agave 4.x `solana-test-validator` for SBPF v3) |
| Through the website | see [FRONTEND_INTEGRATION.md](FRONTEND_INTEGRATION.md) | devnet, with browser wallets |
