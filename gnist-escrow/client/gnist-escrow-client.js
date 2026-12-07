// gnist-escrow-client.js — zero-dependency browser/Node ES module for the Gnist escrow program.
//
// Built to drop into the GNIST website as-is:
//   * no npm packages, no bundler, no CDN (works under `script-src 'self'`)
//   * uses WebCrypto (crypto.subtle) — available in browsers on https/127.0.0.1 and in Node 22+
//   * wallets via the Wallet Standard (Phantom, Solflare, Backpack, ...), raw transaction bytes
//
// Amounts are BigInt token base units (USDC has 6 decimals: 1 USDC = 1_000_000n).
// Addresses are base58 strings everywhere in the public API.

// ---------------------------------------------------------------- constants ---

export const DEFAULT_PROGRAM_ID = 'Hw53K54mLDp6CWGE91vqyNFJ1gc4zgagW6nXwSUsAKGP';
export const SYSTEM_PROGRAM_ID = '11111111111111111111111111111111';
export const TOKEN_PROGRAM_ID = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const ASSOCIATED_TOKEN_PROGRAM_ID = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
export const BPF_LOADER_UPGRADEABLE_ID = 'BPFLoaderUpgradeab1e11111111111111111111111';

export const USDC_MINT = Object.freeze({
  devnet: '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU',
  mainnet: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
});
export const USDC_DECIMALS = 6;

export const FEE_BPS = 500n;
export const MAX_MILESTONES = 16;

export const ESCROW_STATUS = Object.freeze(['Created', 'Funded', 'Active', 'Disputed', 'Completed', 'Cancelled']);
export const MILESTONE_STATUS = Object.freeze(['Pending', 'Submitted', 'Released', 'Refunded']);

/** Anchor custom error codes (6000 + index) → name + message. Mirrors src/error.rs. */
export const ERRORS = Object.freeze({
  6000: ['NotFounder', 'Signer is not the founder of this escrow'],
  6001: ['NotDeveloper', 'Signer is not the hired developer'],
  6002: ['NoDeveloper', 'No developer has been hired yet'],
  6003: ['BadEscrowStatus', 'Escrow is not in the right status for this action'],
  6004: ['BadMilestoneStatus', 'Milestone is not in the right status for this action'],
  6005: ['BadMilestoneCount', 'Milestone count must be between 1 and 16'],
  6006: ['BadMilestoneIndex', 'Milestones must be added in order, starting at index 0'],
  6007: ['MilestonesIncomplete', 'Not every milestone has been added yet'],
  6008: ['Overflow', 'Arithmetic overflow'],
  6009: ['ZeroAmount', 'Amount must be greater than zero'],
  6010: ['WrongEscrow', 'Milestone does not belong to this escrow'],
  6011: ['NotParty', 'Signer is neither the founder nor the developer'],
  6012: ['InvalidDeveloper', 'Developer address is not allowed'],
  6013: ['NotAdmin', 'Signer is not the config admin'],
  6014: ['NotUpgradeAuthority', 'Signer is not the program upgrade authority'],
  6015: ['WrongMint', 'Mint is not the mint accepted by Gnist'],
  6016: ['InvalidAddress', 'Address must not be the default pubkey'],
  6017: ['VaultInsolvent', 'Vault balance is lower than the amount still owed'],
});

// 8-byte Anchor discriminators (from target/idl/gnist_escrow.json; checked by client tests).
const IX = Object.freeze({
  initConfig: [23, 235, 115, 232, 168, 96, 1, 231],
  updateConfig: [29, 158, 252, 191, 10, 83, 219, 99],
  initialize: [175, 175, 109, 31, 13, 152, 155, 237],
  addMilestone: [165, 18, 177, 128, 204, 172, 23, 249],
  fund: [218, 188, 111, 221, 152, 113, 174, 7],
  cancelOffer: [92, 203, 223, 40, 92, 89, 53, 119],
  hire: [147, 104, 157, 206, 56, 175, 129, 205],
  submit: [88, 166, 102, 181, 162, 127, 170, 48],
  approve: [69, 74, 217, 36, 115, 117, 97, 76],
  dispute: [216, 92, 128, 146, 202, 85, 135, 73],
  resolve: [246, 150, 236, 206, 108, 63, 58, 10],
  refund: [2, 96, 183, 251, 63, 208, 46, 46],
});
export const INSTRUCTION_DISCRIMINATORS = IX;

export const ACCOUNT_DISCRIMINATORS = Object.freeze({
  Config: [155, 12, 170, 224, 30, 250, 204, 130],
  Escrow: [31, 213, 123, 187, 186, 22, 218, 155],
  Milestone: [38, 210, 239, 177, 85, 184, 10, 44],
});

export const ACCOUNT_SIZES = Object.freeze({ Config: 128, Escrow: 512, Milestone: 256 });

/**
 * Fixed byte offsets (discriminator included). Stable forever — the program only ever
 * adds fields inside `reserved`. Use with getProgramAccounts `memcmp` filters, e.g.
 * "all escrows where I am founder": { memcmp: { offset: ESCROW_OFFSETS.founder, bytes: myWallet } }.
 */
export const ESCROW_OFFSETS = Object.freeze({
  version: 8, bump: 9, vaultBump: 10, status: 11, milestoneCount: 12, milestonesAdded: 13,
  feeBps: 14, founder: 16, developer: 48, mint: 80, vault: 112, projectId: 144,
  totalAmount: 176, releasedAmount: 184, refundedAmount: 192, feesPaid: 200,
  createdAt: 208, fundedAt: 216, reserved: 224,
});
export const MILESTONE_OFFSETS = Object.freeze({
  version: 8, bump: 9, index: 10, status: 11, escrow: 12, amount: 44,
  submittedAt: 52, settledAt: 60, reserved: 68,
});
export const CONFIG_OFFSETS = Object.freeze({
  version: 8, bump: 9, admin: 10, platform: 42, mint: 74, reserved: 106,
});

// ------------------------------------------------------------------- base58 ---

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

export function base58Encode(bytes) {
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  let s = '';
  while (n > 0n) { s = B58[Number(n % 58n)] + s; n /= 58n; }
  for (const b of bytes) { if (b !== 0) break; s = '1' + s; }
  return s;
}

export function base58Decode(str) {
  if (typeof str !== 'string' || !str) throw new Error('Invalid base58 string');
  let n = 0n;
  for (const c of str) {
    const i = B58.indexOf(c);
    if (i < 0) throw new Error('Invalid base58 character');
    n = n * 58n + BigInt(i);
  }
  const out = [];
  while (n > 0n) { out.unshift(Number(n & 0xffn)); n >>= 8n; }
  for (const c of str) { if (c !== '1') break; out.unshift(0); }
  return Uint8Array.from(out);
}

/** Decodes and validates a 32-byte Solana address. */
export function addressBytes(address) {
  const b = base58Decode(address);
  if (b.length !== 32) throw new Error(`Invalid Solana address: ${address}`);
  return b;
}

// ---------------------------------------------------------------- hashing ---

const subtle = () => {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new Error('WebCrypto unavailable (use https://, 127.0.0.1, or Node 22+)');
  return s;
};

export async function sha256(bytes) {
  return new Uint8Array(await subtle().digest('SHA-256', bytes));
}

const utf8 = (s) => new TextEncoder().encode(s);

const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};

// ---------------------------------------------------------- ed25519 / PDAs ---

const P = 2n ** 255n - 19n;
const mod = (a) => ((a % P) + P) % P;
const pow = (b, e) => {
  let r = 1n; b = mod(b);
  while (e > 0n) { if (e & 1n) r = (r * b) % P; b = (b * b) % P; e >>= 1n; }
  return r;
};
const D = mod(-121665n * pow(121666n, P - 2n));

/** True if the 32 bytes decompress to an ed25519 point (i.e. could have a private key). */
export function isOnCurve(bytes) {
  const b = Uint8Array.from(bytes);
  b[31] &= 0x7f;
  let y = 0n;
  for (let i = 31; i >= 0; i--) y = (y << 8n) | BigInt(b[i]);
  y = mod(y);
  const y2 = (y * y) % P;
  const u = mod(y2 - 1n);
  const v = mod(D * y2 + 1n);
  const x2 = (u * pow(v, P - 2n)) % P;
  return x2 === 0n || pow(x2, (P - 1n) / 2n) === 1n;
}

/** Same algorithm as `Pubkey::find_program_address`. Returns [address, bump]. */
export async function findProgramAddress(seeds, programId) {
  const program = addressBytes(programId);
  for (const s of seeds) if (s.length > 32) throw new Error('PDA seed longer than 32 bytes');
  const marker = utf8('ProgramDerivedAddress');
  for (let bump = 255; bump >= 0; bump--) {
    const hash = await sha256(concat(...seeds, Uint8Array.of(bump), program, marker));
    if (!isOnCurve(hash)) return [base58Encode(hash), bump];
  }
  throw new Error('Unable to find a viable program address bump');
}

/**
 * 32-byte project id for the escrow PDA. Pass something globally unique — e.g.
 * `deriveProjectId('gnist', founderWallet, websiteProjectId, randomSalt)`.
 * (Website SQLite ids alone are NOT unique across deployments.)
 */
export async function deriveProjectId(...parts) {
  return sha256(utf8(parts.map(String).join(':')));
}

export async function associatedTokenAddress(owner, mint, tokenProgram = TOKEN_PROGRAM_ID) {
  const [ata] = await findProgramAddress(
    [addressBytes(owner), addressBytes(tokenProgram), addressBytes(mint)],
    ASSOCIATED_TOKEN_PROGRAM_ID,
  );
  return ata;
}

// ------------------------------------------------------------------- borsh ---

const u8 = (n) => Uint8Array.of(Number(n));
const u64 = (n) => {
  const v = BigInt(n);
  if (v < 0n || v > 0xffffffffffffffffn) throw new Error('u64 out of range');
  const out = new Uint8Array(8);
  new DataView(out.buffer).setBigUint64(0, v, true);
  return out;
};
const bytes32 = (b) => {
  const out = Uint8Array.from(b);
  if (out.length !== 32) throw new Error('Expected 32 bytes');
  return out;
};
const data = (disc, ...args) => concat(Uint8Array.from(disc), ...args);

const meta = (address, signer = false, writable = false) => ({ address, signer, writable });

// --------------------------------------------------------------- the client ---

/**
 * @param {{ programId?: string }} [opts] programId — set this to YOUR deployed program id.
 */
export function createGnistEscrowClient({ programId = DEFAULT_PROGRAM_ID } = {}) {
  addressBytes(programId);
  const pid = programId;

  const pdas = {
    config: () => findProgramAddress([utf8('gnist'), utf8('config')], pid),
    escrow: (projectId) => findProgramAddress([utf8('gnist'), utf8('escrow'), bytes32(projectId)], pid),
    vault: (escrow) => findProgramAddress([utf8('gnist'), utf8('vault'), addressBytes(escrow)], pid),
    milestone: (escrow, index) =>
      findProgramAddress([utf8('gnist'), utf8('milestone'), addressBytes(escrow), u8(index)], pid),
    programData: () => findProgramAddress([addressBytes(pid)], BPF_LOADER_UPGRADEABLE_ID),
  };

  const escrowAndVault = async (projectId) => {
    const [escrow] = await pdas.escrow(projectId);
    const [vault] = await pdas.vault(escrow);
    return { escrow, vault };
  };

  const ix = (accounts, bytes) => ({ programAddress: pid, accounts, data: bytes });

  const instructions = {
    /** One-time, signed by the program UPGRADE AUTHORITY. */
    async initConfig({ authority, admin, platform, mint }) {
      const [config] = await pdas.config();
      const [programData] = await pdas.programData();
      return ix([
        meta(authority, true, true), meta(config, false, true), meta(pid),
        meta(programData), meta(mint), meta(SYSTEM_PROGRAM_ID),
      ], data(IX.initConfig, addressBytes(admin), addressBytes(platform)));
    },

    async updateConfig({ admin, newAdmin, newPlatform, mint }) {
      const [config] = await pdas.config();
      return ix([meta(admin, true), meta(config, false, true), meta(mint)],
        data(IX.updateConfig, addressBytes(newAdmin), addressBytes(newPlatform)));
    },

    async initialize({ founder, projectId, milestoneCount, mint }) {
      const [config] = await pdas.config();
      const { escrow, vault } = await escrowAndVault(projectId);
      return ix([
        meta(founder, true, true), meta(config), meta(escrow, false, true), meta(vault, false, true),
        meta(mint), meta(TOKEN_PROGRAM_ID), meta(SYSTEM_PROGRAM_ID),
      ], data(IX.initialize, bytes32(projectId), u8(milestoneCount)));
    },

    async addMilestone({ founder, projectId, index, amount }) {
      const { escrow } = await escrowAndVault(projectId);
      const [milestone] = await pdas.milestone(escrow, index);
      return ix([meta(founder, true, true), meta(escrow, false, true), meta(milestone, false, true),
        meta(SYSTEM_PROGRAM_ID)], data(IX.addMilestone, u8(index), u64(amount)));
    },

    async fund({ founder, projectId, mint, founderToken }) {
      const { escrow, vault } = await escrowAndVault(projectId);
      founderToken ??= await associatedTokenAddress(founder, mint);
      return ix([meta(founder, true), meta(escrow, false, true), meta(mint),
        meta(founderToken, false, true), meta(vault, false, true), meta(TOKEN_PROGRAM_ID)], data(IX.fund));
    },

    async cancelOffer({ founder, projectId, mint, founderToken }) {
      const { escrow, vault } = await escrowAndVault(projectId);
      founderToken ??= await associatedTokenAddress(founder, mint);
      return ix([meta(founder, true, true), meta(escrow, false, true), meta(mint), meta(vault, false, true),
        meta(founderToken, false, true), meta(TOKEN_PROGRAM_ID)], data(IX.cancelOffer));
    },

    async hire({ founder, projectId, developer }) {
      const [config] = await pdas.config();
      const { escrow } = await escrowAndVault(projectId);
      return ix([meta(founder, true), meta(config), meta(escrow, false, true)],
        data(IX.hire, addressBytes(developer)));
    },

    async submit({ developer, projectId, index }) {
      const { escrow } = await escrowAndVault(projectId);
      const [milestone] = await pdas.milestone(escrow, index);
      return ix([meta(developer, true), meta(escrow), meta(milestone, false, true)], data(IX.submit));
    },

    /** `platform` = config.platform (read it with `fetchConfig`). Token accounts default to ATAs. */
    async approve({ founder, projectId, index, mint, developer, platform, developerToken, platformToken }) {
      const [config] = await pdas.config();
      const { escrow, vault } = await escrowAndVault(projectId);
      const [milestone] = await pdas.milestone(escrow, index);
      developerToken ??= await associatedTokenAddress(developer, mint);
      platformToken ??= await associatedTokenAddress(platform, mint);
      return ix([
        meta(founder, true), meta(config), meta(escrow, false, true), meta(milestone, false, true),
        meta(mint), meta(vault, false, true), meta(developerToken, false, true),
        meta(platformToken, false, true), meta(TOKEN_PROGRAM_ID),
      ], data(IX.approve));
    },

    async dispute({ signer, projectId }) {
      const { escrow } = await escrowAndVault(projectId);
      return ix([meta(signer, true), meta(escrow, false, true)], data(IX.dispute));
    },

    /** Needs BOTH founder and developer signatures on the same transaction. */
    async resolve({ founder, developer, projectId }) {
      const { escrow } = await escrowAndVault(projectId);
      return ix([meta(founder, true), meta(developer, true), meta(escrow, false, true)], data(IX.resolve));
    },

    async refund({ founder, projectId, index, mint, founderToken }) {
      const { escrow, vault } = await escrowAndVault(projectId);
      const [milestone] = await pdas.milestone(escrow, index);
      founderToken ??= await associatedTokenAddress(founder, mint);
      return ix([
        meta(founder, true), meta(escrow, false, true), meta(milestone, false, true), meta(mint),
        meta(vault, false, true), meta(founderToken, false, true), meta(TOKEN_PROGRAM_ID),
      ], data(IX.refund));
    },
  };

  /** Full "post a funded job" sequence for one founder-signed transaction. */
  async function createOfferInstructions({ founder, projectId, mint, amounts }) {
    if (!amounts.length || amounts.length > MAX_MILESTONES) throw new Error('1–16 milestones required');
    const list = [await instructions.initialize({ founder, projectId, milestoneCount: amounts.length, mint })];
    for (let i = 0; i < amounts.length; i++) {
      list.push(await instructions.addMilestone({ founder, projectId, index: i, amount: amounts[i] }));
    }
    list.push(await instructions.fund({ founder, projectId, mint }));
    return list;
  }

  // Every fetch checks the account is owned by this program before decoding.
  const load = async (rpc, address) => {
    const acc = await rpc.getAccount(address);
    if (!acc) return null;
    if (acc.owner !== pid) throw new Error(`Account ${address} is not owned by the Gnist program`);
    return acc.data;
  };

  async function fetchConfig(rpc) {
    const [config] = await pdas.config();
    const raw = await load(rpc, config);
    return raw && { address: config, ...decodeConfig(raw) };
  }

  async function fetchEscrow(rpc, projectId) {
    const { escrow } = await escrowAndVault(projectId);
    const raw = await load(rpc, escrow);
    return raw && { address: escrow, ...decodeEscrow(raw) };
  }

  async function fetchMilestones(rpc, projectId, count) {
    const { escrow } = await escrowAndVault(projectId);
    const out = [];
    for (let i = 0; i < count; i++) {
      const [address] = await pdas.milestone(escrow, i);
      const raw = await load(rpc, address);
      out.push(raw && { address, ...decodeMilestone(raw) });
    }
    return out;
  }

  return Object.freeze({
    programId: pid, pdas, instructions, createOfferInstructions,
    fetchConfig, fetchEscrow, fetchMilestones,
  });
}

// ---------------------------------------------------------------- decoders ---

const checkDisc = (raw, name) => {
  const want = ACCOUNT_DISCRIMINATORS[name];
  if (raw.length < ACCOUNT_SIZES[name] || want.some((b, i) => raw[i] !== b)) {
    throw new Error(`Account data is not a Gnist ${name}`);
  }
};
const view = (raw) => new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
const key = (raw, o) => base58Encode(raw.subarray(o, o + 32));
const DEFAULT_KEY = SYSTEM_PROGRAM_ID; // base58 of 32 zero bytes

export function decodeConfig(raw) {
  checkDisc(raw, 'Config');
  const o = CONFIG_OFFSETS;
  return {
    version: raw[o.version], bump: raw[o.bump],
    admin: key(raw, o.admin), platform: key(raw, o.platform), mint: key(raw, o.mint),
  };
}

export function decodeEscrow(raw) {
  checkDisc(raw, 'Escrow');
  const o = ESCROW_OFFSETS, dv = view(raw);
  const developer = key(raw, o.developer);
  return {
    version: raw[o.version], bump: raw[o.bump], vaultBump: raw[o.vaultBump],
    status: ESCROW_STATUS[raw[o.status]] ?? `Unknown(${raw[o.status]})`,
    milestoneCount: raw[o.milestoneCount], milestonesAdded: raw[o.milestonesAdded],
    feeBps: dv.getUint16(o.feeBps, true),
    founder: key(raw, o.founder),
    developer: developer === DEFAULT_KEY ? null : developer,
    mint: key(raw, o.mint), vault: key(raw, o.vault),
    projectId: raw.slice(o.projectId, o.projectId + 32),
    totalAmount: dv.getBigUint64(o.totalAmount, true),
    releasedAmount: dv.getBigUint64(o.releasedAmount, true),
    refundedAmount: dv.getBigUint64(o.refundedAmount, true),
    feesPaid: dv.getBigUint64(o.feesPaid, true),
    createdAt: dv.getBigInt64(o.createdAt, true),
    fundedAt: dv.getBigInt64(o.fundedAt, true),
  };
}

export function decodeMilestone(raw) {
  checkDisc(raw, 'Milestone');
  const o = MILESTONE_OFFSETS, dv = view(raw);
  return {
    version: raw[o.version], bump: raw[o.bump], index: raw[o.index],
    status: MILESTONE_STATUS[raw[o.status]] ?? `Unknown(${raw[o.status]})`,
    escrow: key(raw, o.escrow),
    amount: dv.getBigUint64(o.amount, true),
    submittedAt: dv.getBigInt64(o.submittedAt, true),
    settledAt: dv.getBigInt64(o.settledAt, true),
  };
}

/** Same rounding as the program: fee rounds down, developer gets the rest. */
export function splitPayout(amount) {
  const a = BigInt(amount);
  const fee = (a * FEE_BPS) / 10_000n;
  return { developer: a - fee, platform: fee };
}

// ----------------------------------------------------- token helper instrs ---

/** CreateIdempotent on the Associated Token program — safe to include every time. */
export async function createAssociatedTokenAccountIdempotent({ payer, owner, mint }) {
  const ata = await associatedTokenAddress(owner, mint);
  return {
    programAddress: ASSOCIATED_TOKEN_PROGRAM_ID,
    accounts: [meta(payer, true, true), meta(ata, false, true), meta(owner), meta(mint),
      meta(SYSTEM_PROGRAM_ID), meta(TOKEN_PROGRAM_ID)],
    data: Uint8Array.of(1),
  };
}

// --------------------------------------------------- legacy tx compilation ---

const shortvec = (n) => {
  const out = [];
  for (;;) {
    let b = n & 0x7f; n >>= 7;
    if (n === 0) { out.push(b); return Uint8Array.from(out); }
    out.push(b | 0x80);
  }
};

/**
 * Compiles instructions into a legacy transaction message.
 * Returns { message: Uint8Array, signers: string[] } — signers in signature order.
 */
export function compileMessage({ feePayer, recentBlockhash, instructions }) {
  const keys = new Map([[feePayer, { signer: true, writable: true }]]);
  const touch = (a, s, w) => {
    const k = keys.get(a) ?? { signer: false, writable: false };
    k.signer ||= s; k.writable ||= w; keys.set(a, k);
  };
  for (const i of instructions) {
    for (const m of i.accounts) touch(m.address, m.signer, m.writable);
    touch(i.programAddress, false, false);
  }
  const all = [...keys.entries()];
  const rank = ([a, k]) => (a === feePayer ? -1 : (k.signer ? 0 : 2) + (k.writable ? 0 : 1));
  all.sort((x, y) => rank(x) - rank(y));
  const order = all.map(([a]) => a);
  const signers = all.filter(([, k]) => k.signer).map(([a]) => a);
  const header = Uint8Array.of(
    signers.length,
    all.filter(([, k]) => k.signer && !k.writable).length,
    all.filter(([, k]) => !k.signer && !k.writable).length,
  );
  const idx = (a) => order.indexOf(a);
  const ixBytes = instructions.map((i) => concat(
    u8(idx(i.programAddress)),
    shortvec(i.accounts.length), Uint8Array.from(i.accounts.map((m) => idx(m.address))),
    shortvec(i.data.length), i.data,
  ));
  const message = concat(
    header, shortvec(order.length), ...order.map(addressBytes),
    addressBytes(recentBlockhash), shortvec(instructions.length), ...ixBytes,
  );
  return { message, signers };
}

/** Wire-format transaction. `signatures` defaults to zeroed slots (wallet fills them). */
export function serializeTransaction({ message, signers }, signatures = []) {
  const sigs = signers.map((_, i) => signatures[i] ?? new Uint8Array(64));
  return concat(shortvec(sigs.length), ...sigs, message);
}

// -------------------------------------------------------------------- rpc ---

/**
 * Minimal JSON-RPC client. NOTE for the GNIST website: its CSP is `connect-src 'self'`,
 * so either proxy RPC through server.mjs (recommended) and pass that URL here, or add
 * the RPC origin to connect-src.
 */
export function createRpc(url) {
  let id = 0;
  const call = async (method, params = []) => {
    const res = await fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
    });
    const body = await res.json();
    if (body.error) throw Object.assign(new Error(body.error.message), { rpc: body.error });
    return body.result;
  };
  const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const toB64 = (u) => btoa(String.fromCharCode(...u));
  const rpc = {
    call,
    async getLatestBlockhash() {
      return (await call('getLatestBlockhash', [{ commitment: 'confirmed' }])).value.blockhash;
    },
    /** { data: Uint8Array, owner, lamports } or null if the account does not exist. */
    async getAccount(address) {
      const r = await call('getAccountInfo', [address, { encoding: 'base64', commitment: 'confirmed' }]);
      return r.value ? { data: b64(r.value.data[0]), owner: r.value.owner, lamports: r.value.lamports } : null;
    },
    async getTokenBalance(address) {
      try {
        return BigInt((await call('getTokenAccountBalance', [address, { commitment: 'confirmed' }])).value.amount);
      } catch { return null; }
    },
    async simulate(wireTx) {
      return (await call('simulateTransaction', [toB64(wireTx), {
        encoding: 'base64', sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed',
      }])).value;
    },
    async sendRaw(wireTx) {
      return call('sendTransaction', [toB64(wireTx), { encoding: 'base64', preflightCommitment: 'confirmed' }]);
    },
    async confirm(signature, timeoutMs = 60_000) {
      const end = Date.now() + timeoutMs;
      while (Date.now() < end) {
        const [s] = (await call('getSignatureStatuses', [[signature]])).value;
        if (s?.err) throw Object.assign(new Error(explainError(s.err)), { txError: s.err });
        if (s && ['confirmed', 'finalized'].includes(s.confirmationStatus)) return s;
        await new Promise((r) => setTimeout(r, 500));
      }
      throw new Error('Transaction not confirmed in time');
    },
  };
  return rpc;
}

/** Turns an RPC/transaction error or simulation logs into a readable message. */
export function explainError(err, logs = []) {
  const custom = err?.InstructionError?.[1]?.Custom;
  if (custom !== undefined && ERRORS[custom]) return `${ERRORS[custom][0]}: ${ERRORS[custom][1]}`;
  const line = logs.find((l) => l.includes('Error Message:') || l.includes('Error Code:'));
  if (line) return line.replace(/^Program log: /, '');
  return typeof err === 'string' ? err : JSON.stringify(err);
}

// ----------------------------------------------------------- wallet standard ---

/**
 * Discovers Wallet Standard wallets (Phantom, Solflare, Backpack, ...) that can
 * sign-and-send Solana transactions. Call once on page load.
 */
export function discoverWallets() {
  const found = new Set();
  const api = Object.freeze({
    register: (...wallets) => {
      for (const w of wallets) if (w.features?.['solana:signAndSendTransaction']) found.add(w);
      return () => wallets.forEach((w) => found.delete(w));
    },
  });
  globalThis.addEventListener?.('wallet-standard:register-wallet', (e) => {
    try { e.detail(api); } catch { /* ignore broken wallet */ }
  });
  try {
    globalThis.dispatchEvent?.(new CustomEvent('wallet-standard:app-ready', { detail: api }));
  } catch { /* non-browser */ }
  return { list: () => [...found], byName: (name) => [...found].find((w) => w.name.toLowerCase().includes(name.toLowerCase())) };
}

/** Connects and returns the first Wallet Standard account (has `.address`). */
export async function connectWallet(wallet) {
  const { accounts } = await wallet.features['standard:connect'].connect();
  if (!accounts?.length) throw new Error('Wallet returned no accounts');
  return accounts[0];
}

/**
 * Builds, simulates, then asks the wallet to sign and send. `chain` is
 * 'solana:devnet' | 'solana:mainnet' | 'solana:localnet'. Returns the base58 signature.
 */
export async function sendWithWallet({ wallet, account, rpc, instructions, chain = 'solana:devnet' }) {
  const compiled = compileMessage({
    feePayer: account.address, recentBlockhash: await rpc.getLatestBlockhash(), instructions,
  });
  if (compiled.signers.length !== 1) throw new Error('This transaction needs more than one signer');
  const wire = serializeTransaction(compiled);
  const sim = await rpc.simulate(wire);
  if (sim.err) throw Object.assign(new Error(explainError(sim.err, sim.logs ?? [])), { logs: sim.logs });
  const [out] = await wallet.features['solana:signAndSendTransaction'].signAndSendTransaction({
    account, chain, transaction: wire,
  });
  const signature = base58Encode(out.signature);
  await rpc.confirm(signature);
  return signature;
}
