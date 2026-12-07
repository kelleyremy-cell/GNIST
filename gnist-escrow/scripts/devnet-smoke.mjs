#!/usr/bin/env node
// Devnet smoke test with real (test) money. Runs the live program end to end:
//   A) post a 2-milestone job → hire → submit → approve ×2   (95% dev / 5% platform)
//   B) post a 1-milestone job → cancel_offer                  (100% back to founder)
//
// Founder  = your Solana CLI wallet (~/.config/solana/id.json), needs devnet SOL + devnet USDC.
// Developer = a throwaway keypair saved to ./devnet-developer-keypair.json (gitignored),
//             funded with 0.02 SOL from the founder for fees.
//
// Preview (no transactions):  node scripts/devnet-smoke.mjs
// Run for real:               node scripts/devnet-smoke.mjs --yes [--amount 1]
//
// --amount = USDC per milestone (default 1). Flow A spends 2×amount (dev gets 95%, the
// platform fee wallet gets 5% — on this deployment that is your own wallet), flow B
// returns everything.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import {
  createGnistEscrowClient, createRpc, createAssociatedTokenAccountIdempotent, associatedTokenAddress,
  addressBytes, SYSTEM_PROGRAM_ID, DEFAULT_PROGRAM_ID, USDC_MINT,
} from '../client/gnist-escrow-client.js';
import { loadKeypairFile, generateKeypair, keypairFromSecretKey, signTransaction } from '../client/node-signer.mjs';

const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? def : (process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : true);
};
const YES = arg('yes', false) === true;
const PROGRAM_ID = arg('program-id', DEFAULT_PROGRAM_ID);
const URL = arg('url', 'https://api.devnet.solana.com');
const MINT = USDC_MINT.devnet;
const AMOUNT = BigInt(Math.round(Number(arg('amount', '1')) * 1e6));
const DEV_FILE = 'devnet-developer-keypair.json';

const rpc = createRpc(URL);
const escrow = createGnistEscrowClient({ programId: PROGRAM_ID });
const founder = loadKeypairFile(arg('keypair', '~/.config/solana/id.json'));
const developer = existsSync(DEV_FILE)
  ? keypairFromSecretKey(JSON.parse(readFileSync(DEV_FILE, 'utf8')))
  : (() => { const k = generateKeypair(); writeFileSync(DEV_FILE, JSON.stringify([...k.secretKey]), { mode: 0o600 }); return k; })();

const usdc = (n) => (n === null ? 'n/a' : `${(Number(n) / 1e6).toFixed(6)} USDC`);
const tx = (sig) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`;
const addr = (a) => `https://explorer.solana.com/address/${a}?cluster=devnet`;

async function send(label, instructions, signers, payer = founder) {
  const wire = signTransaction({ feePayer: payer.address, recentBlockhash: await rpc.getLatestBlockhash(), instructions }, signers);
  const sim = await rpc.simulate(wire);
  if (sim.err) throw new Error(`${label} simulation failed:\n${(sim.logs ?? []).join('\n')}`);
  const sig = await rpc.sendRaw(wire);
  await rpc.confirm(sig);
  console.log(`  ✔ ${label}\n    ${tx(sig)}`);
}

const config = await escrow.fetchConfig(rpc);
if (!config) throw new Error('Config not initialized — run scripts/init-config.mjs first');
const founderAta = await associatedTokenAddress(founder.address, MINT);
const devAta = await associatedTokenAddress(developer.address, MINT);
const platformAta = await associatedTokenAddress(config.platform, MINT);
const founderUsdc = await rpc.getTokenBalance(founderAta);
const founderSol = (await rpc.call('getBalance', [founder.address])).value / 1e9;

console.log(`Program     ${PROGRAM_ID}\nFounder     ${founder.address}  (${founderSol} SOL, ${usdc(founderUsdc)})`);
console.log(`Developer   ${developer.address}  (throwaway, ${DEV_FILE})\nFee wallet  ${config.platform}`);
console.log(`Plan        flow A: 2 × ${usdc(AMOUNT)} → hire → submit → approve ×2 ; flow B: 1 × ${usdc(AMOUNT)} → cancel_offer`);

if ((founderUsdc ?? 0n) < 2n * AMOUNT) {
  console.log(`\nNot enough devnet USDC. Get some at https://faucet.circle.com (network: Solana Devnet,`);
  console.log(`address: ${founder.address}), then re-run.`);
  process.exit(1);
}
if (!YES) { console.log('\nPreview only. Re-run with --yes to send the transactions.'); process.exit(0); }

// Give the developer a little SOL for fees + make sure everyone has a USDC account.
const solTransfer = {
  programAddress: SYSTEM_PROGRAM_ID,
  accounts: [{ address: founder.address, signer: true, writable: true }, { address: developer.address, signer: false, writable: true }],
  data: (() => { const d = new Uint8Array(12); const v = new DataView(d.buffer); v.setUint32(0, 2, true); v.setBigUint64(4, 20_000_000n, true); return d; })(),
};
await send('fund developer with 0.02 SOL + create USDC accounts', [
  solTransfer,
  await createAssociatedTokenAccountIdempotent({ payer: founder.address, owner: developer.address, mint: MINT }),
  await createAssociatedTokenAccountIdempotent({ payer: founder.address, owner: config.platform, mint: MINT }),
], [founder]);

const randomId = () => globalThis.crypto.getRandomValues(new Uint8Array(32));

console.log('\nFlow A — pay a developer');
const devBefore = await rpc.getTokenBalance(devAta), feeBefore = await rpc.getTokenBalance(platformAta);
const A = randomId();
await send('initialize + 2 milestones + fund (one tx)', await escrow.createOfferInstructions({
  founder: founder.address, projectId: A, mint: MINT, amounts: [AMOUNT, AMOUNT] }), [founder]);
const eA = await escrow.fetchEscrow(rpc, A);
console.log(`    escrow ${addr(eA.address)}\n    vault  ${addr(eA.vault)}  holds ${usdc(await rpc.getTokenBalance(eA.vault))}`);
await send('hire developer', [await escrow.instructions.hire({ founder: founder.address, projectId: A, developer: developer.address })], [founder]);
for (const i of [0, 1]) {
  await send(`developer submits milestone ${i}`, [await escrow.instructions.submit({ developer: developer.address, projectId: A, index: i })], [developer], developer);
  await send(`founder approves milestone ${i}`, [await escrow.instructions.approve({
    founder: founder.address, projectId: A, index: i, mint: MINT, developer: developer.address, platform: config.platform })], [founder]);
}
const fA = await escrow.fetchEscrow(rpc, A);
console.log(`    status ${fA.status} | developer +${usdc((await rpc.getTokenBalance(devAta)) - devBefore)} | fee wallet +${usdc((await rpc.getTokenBalance(platformAta)) - feeBefore)} | vault ${usdc(await rpc.getTokenBalance(fA.vault))}`);

console.log('\nFlow B — cancel an offer');
const before = await rpc.getTokenBalance(founderAta);
const B = randomId();
await send('post 1-milestone job (funded)', await escrow.createOfferInstructions({
  founder: founder.address, projectId: B, mint: MINT, amounts: [AMOUNT] }), [founder]);
const vaultB = (await escrow.fetchEscrow(rpc, B)).vault;
await send('cancel_offer', [await escrow.instructions.cancelOffer({ founder: founder.address, projectId: B, mint: MINT })], [founder]);
console.log(`    status ${(await escrow.fetchEscrow(rpc, B)).status} | founder USDC change ${usdc((await rpc.getTokenBalance(founderAta)) - before)} | vault closed: ${(await rpc.getAccount(vaultB)) === null}`);

console.log('\nDone. Developer keypair kept in', DEV_FILE, '(devnet only — delete when finished).');
addressBytes(PROGRAM_ID);
