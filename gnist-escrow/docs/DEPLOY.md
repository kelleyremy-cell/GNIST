# Deploying the Gnist escrow program

Follow this guide from top to bottom. Do it on **devnet** first. Move to mainnet only after
the devnet checks in step 9 pass.

You will end up with:

- a deployed program, with you as its **upgrade authority**
- a `Config` account that holds the platform fee wallet and the accepted USDC mint
- the values the website needs: program id, IDL, cluster, mint and fee wallet

---

## 0. Install the tools (once)

| Tool | Version used to build and test this repo |
|---|---|
| Rust | 1.99.1 (pinned in `rust-toolchain.toml`, installed automatically by rustup) |
| Solana CLI (Agave) | 3.1.x works for deploying; 4.x needed only for a local v3 validator |
| Anchor CLI | **1.2.2** (pinned in `Anchor.toml`; builds SBPF **v3** by default) |
| platform-tools | **v1.57** |
| Node.js | 22+ |

> **SBPF v3 is required.** Devnet (and soon mainnet) rejects new deployments of SBPF v0/v1/v2
> (SIMD-0500) with `Detected sbpf_version required by the executable which are not enabled`.
> Anchor 1.2.2 + platform-tools v1.57 build v3. Check any build with:
> `python3 -c "import struct;print('sbpf', struct.unpack('<I', open('target/deploy/gnist_escrow.so','rb').read()[48:52])[0])"` → must print `sbpf 3`.

```bash
# Rust
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh

# Solana CLI
sh -c "$(curl -sSfL https://release.anza.xyz/stable/install)"

# Anchor (via AVM)
cargo install --git https://github.com/otter-sec/anchor avm --force
avm install 1.2.2 && avm use 1.2.2
cargo build-sbf --install-only --tools-version v1.57   # SBPF v3 toolchain (~500 MB)

solana --version && anchor --version && node --version
```

If a build fails with `not a directory: .../platform-tools/rust/lib` or `Unable to rename`,
an earlier download was interrupted: run
`cargo build-sbf --install-only --tools-version v1.57 --force-tools-install` (only one at a time).
If linking fails with `truncated or malformed archive`, run `rm -rf target/debug` and rebuild.

## 1. Clone, build and test

```bash
git clone <this repo> gnist-smart-contract
cd gnist-smart-contract
NO_DNA=1 anchor build            # -> target/deploy/gnist_escrow.so, target/idl/gnist_escrow.json
cargo test                       # 17 program tests (LiteSVM)
node --test client/test/client.test.mjs   # 8 client tests (offline)
node client/test/e2e.localnet.mjs         # full flow on a local validator (needs Agave 4.x solana-test-validator for v3)
```

Every test must pass before you deploy.

## 2. Point the CLI at devnet

> ⚠️ Check this first. A Solana CLI can be left pointed at mainnet, where deploying costs real SOL.

```bash
solana config set --url devnet
solana config get                # RPC URL must say devnet
```

## 3. The deployer wallet = upgrade authority

The wallet that deploys becomes the program's **upgrade authority**. It is the only key
that can upgrade the program or run `init_config`. Back it up somewhere safe and offline.

```bash
solana-keygen new -o ~/.config/solana/id.json    # skip if you already have one
solana config set --keypair ~/.config/solana/id.json
solana address
solana airdrop 2                 # devnet only; if rate-limited use https://faucet.solana.com
solana balance
```

## 4. Give the program its own id

`target/` is never committed, so a fresh clone has no program keypair yet. Create one and
write its id into the code:

```bash
anchor keys sync                 # creates target/deploy/gnist_escrow-keypair.json if missing
                                 # and updates declare_id! + Anchor.toml
anchor keys list                 # prints your PROGRAM_ID
NO_DNA=1 anchor build            # rebuild so the new id is compiled in
```

Write down `PROGRAM_ID`. Keep `target/deploy/gnist_escrow-keypair.json`, but never commit it.

## 5. Check the cost

The binary is about 426 KB. We reserve **1,000,000 bytes**, so later upgrades never need
`solana program extend` (the program's "space" can't run out on an upgrade):

```bash
solana rent 1000045              # rent for the reserved program space (+45-byte header)
solana balance
```

You need that amount plus about 0.1 SOL for fees. On devnet, airdrop more if needed.

## 6. Deploy

```bash
solana program deploy target/deploy/gnist_escrow.so \
  --program-id target/deploy/gnist_escrow-keypair.json \
  --max-len 1000000 --url devnet
```

> ⚠️ Don't rely on `anchor deploy -- --max-len …`. In Anchor 1.2.2 `anchor deploy` is
> deprecated and **ignores** the extra `--max-len`. If you already deployed without the
> reserve, top it up once (the extra amount = 1,000,000 − current Data Length):
> `solana program extend <PROGRAM_ID> <EXTRA_BYTES> --url devnet`

Optionally upload the IDL on-chain so explorers and Anchor clients can find it:
`anchor idl init <PROGRAM_ID> --filepath target/idl/gnist_escrow.json --provider.cluster devnet`
(`anchor deploy` does this automatically).

If a deploy is interrupted, the CLI prints a buffer address and a seed phrase. Recover with
`solana program close --buffers` to get the SOL back, then deploy again.

## 7. Verify the deployment

```bash
solana program show <PROGRAM_ID> --url devnet
```

Check:

- **Owner** is `BPFLoaderUpgradeab1e11111111111111111111111`
- **Authority** is your wallet (`solana address`)
- **Data Length** is about 1,000,000 bytes (the reserved space)

## 8. Create the Config (one time)

This sets the wallet that receives the 5% fee and the USDC mint that escrows must use.
**Until this runs, nobody can create an escrow.**

Pick the fee wallet carefully. Ideally it's a multisig (for example Squads), or at least a
separate wallet from the deployer. The admin can change it later with `update_config`.

```bash
npm run init-config -- --cluster devnet --program-id <PROGRAM_ID> --platform <FEE_WALLET>
```

That is a **dry run**. It prints every address and simulates the transaction. If it says
`Simulation OK`, send it for real:

```bash
npm run init-config -- --cluster devnet --program-id <PROGRAM_ID> --platform <FEE_WALLET> --yes
```

Defaults: `--mint` is USDC for the cluster (devnet `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU`),
`--admin` is your wallet, `--keypair` is `~/.config/solana/id.json`. The script also creates
the fee wallet's USDC token account, so fees have somewhere to land. Running it again is
safe: it detects the existing config and exits.

## 9. Devnet smoke test

Get devnet USDC from https://faucet.circle.com (choose Solana Devnet). Then go through the
flow from the website (see [FRONTEND_INTEGRATION.md](FRONTEND_INTEGRATION.md)) with two
browser wallets, one founder and one developer:

1. Post a job with 2 milestones and fund it. The vault balance equals the total.
2. Cancel offer on a second job. The founder gets everything back.
3. Hire, submit, approve. The developer receives 95% and the fee wallet 5%.

Look up the escrow and vault addresses on https://explorer.solana.com/?cluster=devnet.

## 10. Hand-off to the website

Send these to whoever runs the frontend:

| Item | Where |
|---|---|
| Program id | `anchor keys list` |
| IDL | `target/idl/gnist_escrow.json` (also committed at `idl/gnist_escrow.json`) |
| JS client | `client/gnist-escrow-client.js` |
| Cluster | `devnet` (later `mainnet`) |
| USDC mint | devnet `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU` / mainnet `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` |
| Fee wallet | the `--platform` you used |

If your program id differs from the one committed in `idl/gnist_escrow.json`, copy the
fresh IDL into `idl/` and commit it. **Do not** commit anything under `target/`.

## 11. Upgrading later

```bash
NO_DNA=1 anchor build
solana program deploy target/deploy/gnist_escrow.so --program-id <PROGRAM_ID> --url devnet
```

Thanks to `--max-len`, this works without `extend` until the binary passes about 1 MB.

**Account layout rules for upgrades** (also documented in `programs/gnist-escrow/src/state.rs`):

- Never reorder, resize or remove an existing field.
- Add a new field by taking bytes from the **front** of `reserved` and shrinking `reserved`
  by the same amount. Total size stays 128 / 512 / 256, and the build fails if it doesn't.
- Old accounts read new fields as `0`, so choose fields where zero is a safe default.
- Only append new enum variants at the end.

## 12. Mainnet

Only after the devnet smoke test passes, and ideally after an independent security review:

```bash
solana config set --url mainnet-beta
# fund the deployer: rent from step 5 + ~0.2 SOL
anchor keys list                 # same program id is fine, or a fresh one
solana program deploy target/deploy/gnist_escrow.so --program-id target/deploy/gnist_escrow-keypair.json --max-len 1000000 --url mainnet-beta
npm run init-config -- --cluster mainnet --program-id <PROGRAM_ID> --platform <FEE_WALLET>        # dry run
npm run init-config -- --cluster mainnet --program-id <PROGRAM_ID> --platform <FEE_WALLET> --yes
```

The default `--mint` on mainnet is real USDC (`EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`).

For upgrade-authority safety, move it to a multisig rather than a single laptop key
(`solana program set-upgrade-authority <PROGRAM_ID> --new-upgrade-authority <MULTISIG>`).
Only use `--final`, which makes the program immutable forever, once you are certain no further
changes are needed.

## Security checklist before mainnet

- [ ] All tests in step 1 pass on the exact commit you deploy
- [ ] `solana config get` shows the intended cluster
- [ ] Upgrade authority keypair is backed up offline (or is a multisig)
- [ ] Fee wallet is correct; its USDC token account exists (init-config creates it)
- [ ] `init_config` was sent from the upgrade authority right after deploy
- [ ] Nothing from `target/`, and no `*.json` keypair, is committed
- [ ] Independent review of `programs/gnist-escrow/src` (this code is **not audited**)
