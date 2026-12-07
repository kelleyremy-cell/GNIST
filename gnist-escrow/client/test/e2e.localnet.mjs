// End-to-end: drives the REAL program on a throwaway local validator using only the
// zero-dependency client. Needs `solana-test-validator` on PATH and a built program
// (`anchor build`). Run from the repo root:  node client/test/e2e.localnet.mjs
//
// Nothing here touches devnet or mainnet.

import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import {
  createGnistEscrowClient, createRpc, createAssociatedTokenAccountIdempotent, associatedTokenAddress,
  addressBytes, explainError, compileMessage, serializeTransaction, SYSTEM_PROGRAM_ID, TOKEN_PROGRAM_ID,
  DEFAULT_PROGRAM_ID,
} from '../gnist-escrow-client.js';
import { generateKeypair, signTransaction } from '../node-signer.mjs';

const PROGRAM_SO = new URL('../../target/deploy/gnist_escrow.so', import.meta.url).pathname;
const PROGRAM_ID = process.env.GNIST_PROGRAM_ID || DEFAULT_PROGRAM_ID;
const RPC_PORT = Number(process.env.E2E_RPC_PORT || 18899);
const USDC = 1_000_000n;

if (!existsSync(PROGRAM_SO)) throw new Error(`Build first: ${PROGRAM_SO} missing (run anchor build)`);

const authority = generateKeypair();
const founder = generateKeypair();
const developer = generateKeypair();
const platform = generateKeypair();
const mintKp = generateKeypair();
const mint = mintKp.address;

const ledger = mkdtempSync(join(tmpdir(), 'gnist-e2e-'));
const validator = spawn('solana-test-validator', [
  '--reset', '--quiet', '--ledger', ledger,
  '--rpc-port', String(RPC_PORT), '--faucet-port', String(RPC_PORT + 1001),
  '--upgradeable-program', PROGRAM_ID, PROGRAM_SO, authority.address,
], { stdio: 'ignore' });

const cleanup = () => { validator.kill('SIGINT'); rmSync(ledger, { recursive: true, force: true }); };
process.on('exit', cleanup);

const rpc = createRpc(`http://127.0.0.1:${RPC_PORT}`);
const client = createGnistEscrowClient({ programId: PROGRAM_ID });
const step = (s) => console.log(`  ✔ ${s}`);

async function waitForValidator() {
  for (let i = 0; i < 120; i++) {
    try { if ((await rpc.call('getHealth')) === 'ok') return; } catch { /* starting */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('validator did not start');
}

async function send(feePayer, instructions, signers) {
  const wire = signTransaction({ feePayer: feePayer.address, recentBlockhash: await rpc.getLatestBlockhash(), instructions }, signers);
  const sig = await rpc.sendRaw(wire);
  await rpc.confirm(sig);
  return sig;
}

async function expectFailure(feePayer, instructions, name) {
  const compiled = compileMessage({ feePayer: feePayer.address, recentBlockhash: await rpc.getLatestBlockhash(), instructions });
  const sim = await rpc.simulate(serializeTransaction(compiled));
  assert.ok(sim.err, `expected ${name} failure`);
  const msg = explainError(sim.err, sim.logs ?? []);
  assert.match(msg, new RegExp(name), msg);
}

const u64 = (n) => { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt(n), true); return b; };
const u32 = (n) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n, true); return b; };
const cat = (...p) => Uint8Array.from(p.flatMap((x) => [...x]));

async function createUsdcLikeMint() {
  const lamports = await rpc.call('getMinimumBalanceForRentExemption', [82]);
  const createAccount = {
    programAddress: SYSTEM_PROGRAM_ID,
    accounts: [{ address: founder.address, signer: true, writable: true }, { address: mint, signer: true, writable: true }],
    data: cat(u32(0), u64(lamports), u64(82), addressBytes(TOKEN_PROGRAM_ID)),
  };
  const initMint2 = {
    programAddress: TOKEN_PROGRAM_ID,
    accounts: [{ address: mint, signer: false, writable: true }],
    data: cat([20, 6], addressBytes(founder.address), [0]),
  };
  const founderAta = await associatedTokenAddress(founder.address, mint);
  const mintTo = {
    programAddress: TOKEN_PROGRAM_ID,
    accounts: [
      { address: mint, signer: false, writable: true },
      { address: founderAta, signer: false, writable: true },
      { address: founder.address, signer: true, writable: false },
    ],
    data: cat([7], u64(10_000n * USDC)),
  };
  await send(founder, [createAccount, initMint2,
    await createAssociatedTokenAccountIdempotent({ payer: founder.address, owner: founder.address, mint }),
    await createAssociatedTokenAccountIdempotent({ payer: founder.address, owner: developer.address, mint }),
    await createAssociatedTokenAccountIdempotent({ payer: founder.address, owner: platform.address, mint }),
    mintTo], [founder, mintKp]);
  return founderAta;
}

async function main() {
  console.log(`e2e: program ${PROGRAM_ID} on local validator :${RPC_PORT}`);
  await waitForValidator();
  for (const k of [authority, founder, developer]) {
    await rpc.confirm(await rpc.call('requestAirdrop', [k.address, 10_000_000_000]));
  }
  step('validator up, wallets funded');

  const founderAta = await createUsdcLikeMint();
  const devAta = await associatedTokenAddress(developer.address, mint);
  const platAta = await associatedTokenAddress(platform.address, mint);
  step('test USDC mint + token accounts created');

  // Non-authority cannot create the config.
  await expectFailure(founder, [await client.instructions.initConfig({
    authority: founder.address, admin: founder.address, platform: founder.address, mint })], 'NotUpgradeAuthority');
  await send(authority, [await client.instructions.initConfig({
    authority: authority.address, admin: authority.address, platform: platform.address, mint })], [authority]);
  const config = await client.fetchConfig(rpc);
  assert.equal(config.platform, platform.address);
  step('init_config by upgrade authority (stranger rejected)');

  // ---- Project A: full happy path in as few founder transactions as possible.
  const projectA = new Uint8Array(32).fill(1);
  const amounts = [100n * USDC, 200n * USDC, 300n * USDC];
  await send(founder, await client.createOfferInstructions({ founder: founder.address, projectId: projectA, mint, amounts }), [founder]);
  let escrow = await client.fetchEscrow(rpc, projectA);
  assert.equal(escrow.status, 'Funded');
  assert.equal(escrow.totalAmount, 600n * USDC);
  assert.equal(await rpc.getTokenBalance(escrow.vault), 600n * USDC);
  step('initialize + 3×add_milestone + fund in ONE transaction');

  await send(founder, [await client.instructions.hire({ founder: founder.address, projectId: projectA, developer: developer.address })], [founder]);
  await expectFailure(founder, [await client.instructions.approve({
    founder: founder.address, projectId: projectA, index: 0, mint, developer: developer.address, platform: config.platform })],
  'BadMilestoneStatus');
  for (let i = 0; i < 3; i++) {
    await send(developer, [await client.instructions.submit({ developer: developer.address, projectId: projectA, index: i })], [developer]);
    await send(founder, [await client.instructions.approve({
      founder: founder.address, projectId: projectA, index: i, mint, developer: developer.address, platform: config.platform })], [founder]);
  }
  escrow = await client.fetchEscrow(rpc, projectA);
  assert.equal(escrow.status, 'Completed');
  assert.equal(await rpc.getTokenBalance(devAta), 570n * USDC);
  assert.equal(await rpc.getTokenBalance(platAta), 30n * USDC);
  const ms = await client.fetchMilestones(rpc, projectA, 3);
  assert.ok(ms.every((m) => m.status === 'Released'));
  step('hire → submit → approve ×3: developer 570, platform 30, escrow Completed');

  // ---- Project B: cancel offer after funding.
  const projectB = new Uint8Array(32).fill(2);
  const before = await rpc.getTokenBalance(founderAta);
  await send(founder, await client.createOfferInstructions({ founder: founder.address, projectId: projectB, mint, amounts: [50n * USDC] }), [founder]);
  const vaultB = (await client.fetchEscrow(rpc, projectB)).vault;
  await send(founder, [await client.instructions.cancelOffer({ founder: founder.address, projectId: projectB, mint })], [founder]);
  assert.equal(await rpc.getTokenBalance(founderAta), before);
  assert.equal(await rpc.getAccount(vaultB), null);
  assert.equal((await client.fetchEscrow(rpc, projectB)).status, 'Cancelled');
  step('cancel_offer: full refund, vault closed, escrow Cancelled');

  // ---- Project C: dispute → refund → joint resolve.
  const projectC = new Uint8Array(32).fill(3);
  await send(founder, await client.createOfferInstructions({ founder: founder.address, projectId: projectC, mint, amounts: [10n * USDC, 10n * USDC] }), [founder]);
  await send(founder, [await client.instructions.hire({ founder: founder.address, projectId: projectC, developer: developer.address })], [founder]);
  await send(developer, [await client.instructions.dispute({ signer: developer.address, projectId: projectC })], [developer]);
  await send(founder, [await client.instructions.refund({ founder: founder.address, projectId: projectC, index: 1, mint })], [founder]);
  await send(founder, [await client.instructions.resolve({ founder: founder.address, developer: developer.address, projectId: projectC })], [founder, developer]);
  assert.equal((await client.fetchEscrow(rpc, projectC)).status, 'Active');
  step('dispute → refund → resolve (two signers)');

  console.log('e2e: all checks passed');
}

main().then(() => process.exit(0), (e) => { console.error('e2e FAILED:', e.message, e.logs ?? ''); process.exit(1); });
