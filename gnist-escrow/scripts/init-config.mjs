#!/usr/bin/env node
// One-time post-deploy step: create the Config PDA (fee wallet + accepted USDC mint).
// Must be signed by the program's UPGRADE AUTHORITY (the wallet that deployed it).
//
// Dry run (simulate only — default):
//   node scripts/init-config.mjs --cluster devnet --program-id <ID> --platform <FEE_WALLET>
// Send for real:
//   node scripts/init-config.mjs --cluster devnet --program-id <ID> --platform <FEE_WALLET> --yes
//
// Options:
//   --cluster   devnet | mainnet | localnet         (default devnet)
//   --url       custom RPC URL (overrides --cluster)
//   --program-id <ID>                               (required; `solana address -k target/deploy/gnist_escrow-keypair.json`)
//   --platform  wallet that receives the 5% fee     (required)
//   --admin     wallet allowed to update config     (default: the upgrade authority)
//   --mint      USDC mint                           (default: USDC for the cluster)
//   --keypair   upgrade authority keypair file      (default ~/.config/solana/id.json)
//   --yes       actually send (otherwise simulate only)

import {
  createGnistEscrowClient, createRpc, compileMessage, serializeTransaction, explainError,
  createAssociatedTokenAccountIdempotent, associatedTokenAddress, USDC_MINT, addressBytes,
} from '../client/gnist-escrow-client.js';
import { loadKeypairFile, signTransaction } from '../client/node-signer.mjs';

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => {
  if (a.startsWith('--')) acc.push([a.slice(2), all[i + 1]?.startsWith('--') || all[i + 1] === undefined ? true : all[i + 1]]);
  return acc;
}, []));

const RPCS = { devnet: 'https://api.devnet.solana.com', mainnet: 'https://api.mainnet-beta.solana.com', localnet: 'http://127.0.0.1:8899' };
const cluster = args.cluster ?? 'devnet';
const url = args.url ?? RPCS[cluster];
if (!url) throw new Error(`Unknown cluster ${cluster}`);
if (!args['program-id'] || !args.platform) {
  console.error('Required: --program-id <ID> --platform <FEE_WALLET>. See header of this file.');
  process.exit(2);
}

const authority = loadKeypairFile(args.keypair ?? '~/.config/solana/id.json');
const programId = args['program-id'];
const platform = args.platform;
const admin = args.admin ?? authority.address;
const mint = args.mint ?? (cluster === 'mainnet' ? USDC_MINT.mainnet : USDC_MINT.devnet);
[programId, platform, admin, mint].forEach(addressBytes); // validate

const rpc = createRpc(url);
const client = createGnistEscrowClient({ programId });
const [config] = await client.pdas.config();
const [programData] = await client.pdas.programData();

console.log(`Cluster:            ${cluster} (${url})`);
console.log(`Program:            ${programId}`);
console.log(`ProgramData:        ${programData}`);
console.log(`Config PDA:         ${config}`);
console.log(`Upgrade authority:  ${authority.address}  (signer + fee payer)`);
console.log(`Admin:              ${admin}`);
console.log(`Platform fee wallet ${platform}`);
console.log(`  fee token account ${await associatedTokenAddress(platform, mint)} (created if missing)`);
console.log(`Mint:               ${mint}`);

if (await rpc.getAccount(config)) {
  console.log('\nConfig already exists:', await client.fetchConfig(rpc));
  process.exit(0);
}

const instructions = [
  await client.instructions.initConfig({ authority: authority.address, admin, platform, mint }),
  // The platform needs a token account to receive fees — create its ATA now (idempotent).
  await createAssociatedTokenAccountIdempotent({ payer: authority.address, owner: platform, mint }),
];

const recentBlockhash = await rpc.getLatestBlockhash();
const sim = await rpc.simulate(serializeTransaction(compileMessage({ feePayer: authority.address, recentBlockhash, instructions })));
if (sim.err) {
  console.error('\nSimulation FAILED:', explainError(sim.err, sim.logs ?? []));
  console.error((sim.logs ?? []).join('\n'));
  process.exit(1);
}
console.log(`\nSimulation OK (${sim.unitsConsumed} CU).`);

if (!args.yes) {
  console.log('Dry run only. Re-run with --yes to send.');
  process.exit(0);
}

const sig = await rpc.sendRaw(signTransaction({ feePayer: authority.address, recentBlockhash, instructions }, [authority]));
await rpc.confirm(sig);
console.log('Sent:', sig);
console.log('Config:', await client.fetchConfig(rpc));
