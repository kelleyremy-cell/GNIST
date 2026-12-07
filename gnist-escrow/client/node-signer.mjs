// Node-only helpers (scripts, tests, servers). Never ship to the browser.
// Signs with Node's built-in ed25519 — no dependencies.

import { createPrivateKey, generateKeyPairSync, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { base58Encode, compileMessage, serializeTransaction } from './gnist-escrow-client.js';

const PKCS8_ED25519_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');

/** From a Solana CLI 64-byte secret key (seed || pubkey). */
export function keypairFromSecretKey(secretKey) {
  const sk = Uint8Array.from(secretKey);
  if (sk.length !== 64) throw new Error('Expected a 64-byte Solana secret key');
  const privateKey = createPrivateKey({
    key: Buffer.concat([PKCS8_ED25519_PREFIX, Buffer.from(sk.subarray(0, 32))]),
    format: 'der', type: 'pkcs8',
  });
  return {
    address: base58Encode(sk.subarray(32)),
    secretKey: sk,
    sign: (message) => new Uint8Array(sign(null, Buffer.from(message), privateKey)),
  };
}

/** Loads a Solana CLI keypair file (JSON array of 64 numbers). `~` is expanded. */
export function loadKeypairFile(path = '~/.config/solana/id.json') {
  const p = path.startsWith('~') ? homedir() + path.slice(1) : path;
  return keypairFromSecretKey(JSON.parse(readFileSync(p, 'utf8')));
}

export function generateKeypair() {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const seed = Buffer.from(privateKey.export({ format: 'jwk' }).d, 'base64url');
  const pub = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url');
  return keypairFromSecretKey(Buffer.concat([seed, pub]));
}

/** Compiles + signs with every required keypair; returns wire bytes. */
export function signTransaction({ feePayer, recentBlockhash, instructions }, keypairs) {
  const compiled = compileMessage({ feePayer, recentBlockhash, instructions });
  const signatures = compiled.signers.map((address) => {
    const kp = keypairs.find((k) => k.address === address);
    if (!kp) throw new Error(`Missing signer ${address}`);
    return kp.sign(compiled.message);
  });
  return serializeTransaction(compiled, signatures);
}
