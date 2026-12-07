// Offline unit tests: `node --test client/test/` (from the repo root).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ACCOUNT_DISCRIMINATORS, INSTRUCTION_DISCRIMINATORS, ERRORS, ESCROW_OFFSETS,
  base58Decode, base58Encode, compileMessage, createGnistEscrowClient,
  associatedTokenAddress, splitPayout, isOnCurve, USDC_MINT,
} from '../gnist-escrow-client.js';
import { generateKeypair } from '../node-signer.mjs';

const idl = JSON.parse(readFileSync(new URL('../../idl/gnist_escrow.json', import.meta.url)));
const camel = (s) => s.replace(/_(\w)/g, (_, c) => c.toUpperCase());
const PROGRAM_ID = 'Hw53K54mLDp6CWGE91vqyNFJ1gc4zgagW6nXwSUsAKGP';

test('instruction discriminators match the IDL', () => {
  for (const ix of idl.instructions) {
    assert.deepEqual(INSTRUCTION_DISCRIMINATORS[camel(ix.name)], ix.discriminator, ix.name);
  }
  assert.equal(Object.keys(INSTRUCTION_DISCRIMINATORS).length, idl.instructions.length);
});

test('account discriminators and error codes match the IDL', () => {
  for (const a of idl.accounts) assert.deepEqual(ACCOUNT_DISCRIMINATORS[a.name], a.discriminator);
  for (const e of idl.errors) assert.equal(ERRORS[e.code][0], e.name);
});

test('account order of every instruction matches the IDL', async () => {
  const c = createGnistEscrowClient({ programId: PROGRAM_ID });
  const k = () => generateKeypair().address;
  const projectId = new Uint8Array(32).fill(7);
  const mint = USDC_MINT.devnet;
  const built = {
    init_config: await c.instructions.initConfig({ authority: k(), admin: k(), platform: k(), mint }),
    update_config: await c.instructions.updateConfig({ admin: k(), newAdmin: k(), newPlatform: k(), mint }),
    initialize: await c.instructions.initialize({ founder: k(), projectId, milestoneCount: 2, mint }),
    add_milestone: await c.instructions.addMilestone({ founder: k(), projectId, index: 0, amount: 5n }),
    fund: await c.instructions.fund({ founder: k(), projectId, mint }),
    cancel_offer: await c.instructions.cancelOffer({ founder: k(), projectId, mint }),
    hire: await c.instructions.hire({ founder: k(), projectId, developer: k() }),
    submit: await c.instructions.submit({ developer: k(), projectId, index: 0 }),
    approve: await c.instructions.approve({ founder: k(), projectId, index: 0, mint, developer: k(), platform: k() }),
    dispute: await c.instructions.dispute({ signer: k(), projectId }),
    resolve: await c.instructions.resolve({ founder: k(), developer: k(), projectId }),
    refund: await c.instructions.refund({ founder: k(), projectId, index: 0, mint }),
  };
  for (const ix of idl.instructions) {
    const mine = built[ix.name];
    assert.equal(mine.accounts.length, ix.accounts.length, `${ix.name} account count`);
    ix.accounts.forEach((a, i) => {
      assert.equal(mine.accounts[i].signer, !!a.signer, `${ix.name}.${a.name} signer`);
      assert.equal(mine.accounts[i].writable, !!a.writable, `${ix.name}.${a.name} writable`);
      if (a.address) assert.equal(mine.accounts[i].address, a.address, `${ix.name}.${a.name} address`);
    });
  }
});

test('PDAs match `solana find-program-derived-address`', async () => {
  const c = createGnistEscrowClient({ programId: PROGRAM_ID });
  const projectId = new Uint8Array(32).fill(0xaa);
  const [config] = await c.pdas.config();
  const [escrow] = await c.pdas.escrow(projectId);
  const [vault] = await c.pdas.vault(escrow);
  const [milestone] = await c.pdas.milestone(escrow, 3);
  const [programData] = await c.pdas.programData();
  assert.equal(config, 'CcYnkyWFhgk2mKsnrtN37vMyfWeyZ3ezjeJ9hpCrPAdG');
  assert.equal(escrow, '69HYcZVBkoaySw98zFEaMMGJHo2YmaVy2UGdSo51YE6o');
  assert.equal(vault, 'D7dRj48axCNuTJ71P1qfQ1Mcc41MmNVNYtmQPeW3G2cV');
  assert.equal(milestone, '4tVQwbtgt9koy7rnp51YHHHZ16YBw2iTtQC8GEY6sa17');
  assert.equal(programData, 'd3srbA4EhKGxSProF4MFdWfMtchN1L2oAkich8rC6uf');
  assert.equal(await associatedTokenAddress(escrow, USDC_MINT.devnet), '4xixWFw5EDAFLwxMHPZqBpPKUtaesLm6Q2rUn22iK391');
  assert.equal(isOnCurve(base58Decode(config)), false);
  assert.equal(isOnCurve(base58Decode(generateKeypair().address)), true);
});

test('base58 round-trips, including leading zeros', () => {
  for (const b of [new Uint8Array(32), Uint8Array.of(0, 0, 1, 2, 255), base58Decode(PROGRAM_ID)]) {
    assert.deepEqual(base58Decode(base58Encode(b)), b);
  }
  assert.equal(base58Encode(new Uint8Array(32)), '11111111111111111111111111111111');
});

test('fee split mirrors the program (5%, rounded down)', () => {
  assert.deepEqual(splitPayout(100_000_000n), { developer: 95_000_000n, platform: 5_000_000n });
  assert.deepEqual(splitPayout(19n), { developer: 19n, platform: 0n });
  assert.deepEqual(splitPayout(21n), { developer: 20n, platform: 1n });
});

test('compiled message puts fee payer first and counts signers', () => {
  const a = generateKeypair().address, b = generateKeypair().address, prog = PROGRAM_ID;
  const { message, signers } = compileMessage({
    feePayer: a, recentBlockhash: PROGRAM_ID,
    instructions: [{ programAddress: prog, accounts: [{ address: b, signer: true, writable: false }], data: Uint8Array.of(1) }],
  });
  assert.deepEqual(signers, [a, b]);
  assert.deepEqual([...message.subarray(0, 3)], [2, 1, 1]); // 2 sigs, 1 readonly signer, 1 readonly unsigned
});

test('escrow offsets add up to the fixed 512-byte layout', () => {
  assert.equal(ESCROW_OFFSETS.reserved + 288, 512);
});
