# Connecting the GNIST website to the escrow program

This guide is for the developer rebuilding the GNIST website frontend on top of this program.
Everything needed is in this repo. No npm packages are required.

## What you get

| File | Use |
|---|---|
| `client/gnist-escrow-client.js` | **Browser + Node ES module, zero dependencies.** PDAs, all 12 instructions, account decoders, tx building, RPC, Wallet Standard sending, error messages |
| `client/node-signer.mjs` | Node-only signing with a keypair file (scripts, tests). **Never ship it to the browser.** |
| `idl/gnist_escrow.json` | Anchor IDL, if you prefer Codama / Anchor TS clients |
| `docs/DEPLOY.md` | How the program was deployed and configured |

The client was written for the current website (`server.mjs` + `app.js`):

- no bundler and no CDN, so it works under the site's CSP (`script-src 'self'`)
- crypto uses `crypto.subtle`, which is available on `http://127.0.0.1` and on https
- wallets connect through the Wallet Standard. That is the same Phantom and Solflare
  extensions the sign-in already uses (`window.phantom.solana` / `window.solflare` stay fine
  for `signMessage` login)

## 1. Serve the client from the website

Copy `client/gnist-escrow-client.js` into the website root. Add it to the static map in
`server.mjs`:

```js
const staticFiles = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/gnist-escrow-client.js': ['gnist-escrow-client.js', 'text/javascript; charset=utf-8'],
};
```

Load `app.js` as a module so it can `import`:

```html
<script type="module" src="/app.js"></script>
```

## 2. RPC access under the CSP

The CSP is `connect-src 'self'`, so the page can't call `https://api.devnet.solana.com`
directly. Pick one option:

**A. Proxy through server.mjs (recommended, keeps the CSP strict).** Forward only the
methods the client uses:

```js
const RPC_URL = process.env.GNIST_SOLANA_RPC || 'https://api.devnet.solana.com';
const RPC_METHODS = new Set(['getLatestBlockhash', 'getAccountInfo', 'getTokenAccountBalance',
  'simulateTransaction', 'getSignatureStatuses', 'getProgramAccounts', 'getMinimumBalanceForRentExemption']);

// inside the request handler, after the session check:
if (req.method === 'POST' && p === '/api/solana-rpc') {
  const b = await body(req);
  if (!RPC_METHODS.has(b.method)) throw fail(400, 'RPC method not allowed');
  const r = await fetch(RPC_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: b.method, params: b.params ?? [] }) });
  return send(200, await r.json());
}
```

Then in the browser: `createRpc('/api/solana-rpc')`.

**B. Allow the RPC origin:** add `https://api.devnet.solana.com` to `connect-src`.

The wallet broadcasts the signed transaction itself (`signAndSendTransaction`), so
`sendTransaction` doesn't need to go through your RPC.

## 3. Set up the client

```js
import {
  createGnistEscrowClient, createRpc, discoverWallets, connectWallet, sendWithWallet,
  deriveProjectId, createAssociatedTokenAccountIdempotent, explainError, splitPayout,
  USDC_MINT, USDC_DECIMALS,
} from '/gnist-escrow-client.js';

const PROGRAM_ID = 'Hw53K54mLDp6CWGE91vqyNFJ1gc4zgagW6nXwSUsAKGP';   // devnet deployment (see README)
const CHAIN = 'solana:devnet';                 // 'solana:mainnet' later
const MINT = USDC_MINT.devnet;

const escrow = createGnistEscrowClient({ programId: PROGRAM_ID });
const rpc = createRpc('/api/solana-rpc');
const wallets = discoverWallets();             // call once on load

async function connect(name /* 'phantom' | 'solflare' */) {
  const wallet = wallets.byName(name);
  if (!wallet) throw new Error('Wallet extension not detected');
  return { wallet, account: await connectWallet(wallet) };   // account.address = base58 wallet
}

const send = (session, instructions) =>
  sendWithWallet({ ...session, rpc, instructions, chain: CHAIN });   // simulates first, then wallet signs + sends
```

## 4. Project ↔ escrow mapping

Each website project gets one escrow. The escrow address comes from a 32-byte `projectId`.
Website SQLite ids are **not** globally unique, so add a random salt and **store** the
result in the projects table:

```js
const salt = crypto.getRandomValues(new Uint8Array(16)).join('-');
const projectId = await deriveProjectId('gnist', founderWallet, project.id, salt);
const projectIdHex = [...projectId].map((b) => b.toString(16).padStart(2, '0')).join('');
// save projectIdHex (+ program id + cluster) on the project row
```

Suggested new columns: `escrow_project_id TEXT`, `escrow_program_id TEXT`, `escrow_cluster TEXT`.

## 5. The flows

Amounts are **BigInt base units**: USDC has 6 decimals, so `250 USDC = 250_000_000n`.

```js
const usdc = (n) => BigInt(Math.round(n * 10 ** USDC_DECIMALS));
```

### Founder posts and funds a job (one transaction)

```js
await send(founder, await escrow.createOfferInstructions({
  founder: founder.account.address, projectId, mint: MINT,
  amounts: [usdc(100), usdc(200), usdc(300)],          // 1–16 milestones
}));
```

The founder's USDC token account must hold the total.

### Founder cancels the offer (before hiring): full refund, no fee

```js
await send(founder, [await escrow.instructions.cancelOffer({ founder: founder.account.address, projectId, mint: MINT })]);
```

### Founder hires a developer

```js
await send(founder, [await escrow.instructions.hire({ founder: founder.account.address, projectId, developer: devWallet })]);
```

### Developer submits milestone `i`

```js
await send(dev, [await escrow.instructions.submit({ developer: dev.account.address, projectId, index: i })]);
```

### Founder approves milestone `i`: 95% to the developer, 5% to the platform

```js
const config = await escrow.fetchConfig(rpc);                 // has config.platform
await send(founder, [
  // make sure the developer can receive USDC (no-op if the account exists)
  await createAssociatedTokenAccountIdempotent({ payer: founder.account.address, owner: devWallet, mint: MINT }),
  await escrow.instructions.approve({
    founder: founder.account.address, projectId, index: i, mint: MINT,
    developer: devWallet, platform: config.platform,
  }),
]);
```

### Dispute (either party) and refund (founder)

```js
await send(either, [await escrow.instructions.dispute({ signer: either.account.address, projectId })]);
await send(founder, [await escrow.instructions.refund({ founder: founder.account.address, projectId, index: i, mint: MINT })]);
```

`resolve` (ending a dispute) needs **both** the founder and developer signatures on one
transaction. A single-wallet `sendWithWallet` can't do that. Leave it out of v1 of the UI, or
build a two-step partial-signing flow with the wallet's `solana:signTransaction` feature.

## 6. Reading state for the UI

```js
const e = await escrow.fetchEscrow(rpc, projectId);              // null if not created yet
// e.status: Created | Funded | Active | Disputed | Completed | Cancelled
// e.totalAmount, e.releasedAmount, e.refundedAmount, e.feesPaid  (BigInt)
// e.founder, e.developer (null until hired), e.vault (show on Solscan)
const ms = await escrow.fetchMilestones(rpc, projectId, e.milestoneCount);
// ms[i].status: Pending | Submitted | Released | Refunded ; ms[i].amount
const vaultBalance = await rpc.getTokenBalance(e.vault);
const { developer, platform } = splitPayout(ms[0].amount);       // preview the 95/5 split
```

Which buttons to show:

| Escrow status | Founder | Developer |
|---|---|---|
| `Created` | Fund, Cancel offer | — |
| `Funded` | Hire, Cancel offer, Refund milestone | — |
| `Active` | Approve (milestone `Submitted`), Dispute | Submit (milestone `Pending`), Dispute |
| `Disputed` | Refund unsettled milestone | — |
| `Completed` / `Cancelled` | read-only | read-only |

List every escrow for a wallet. The offsets are fixed forever:

```js
import { ESCROW_OFFSETS, ACCOUNT_SIZES } from '/gnist-escrow-client.js';
await rpc.call('getProgramAccounts', [PROGRAM_ID, { encoding: 'base64', filters: [
  { dataSize: ACCOUNT_SIZES.Escrow },
  { memcmp: { offset: ESCROW_OFFSETS.founder, bytes: wallet } },     // or ESCROW_OFFSETS.developer
]}]);
```

## 7. Errors

`sendWithWallet` simulates before asking the wallet to sign. On failure it throws a readable
message, such as `BadEscrowStatus: Escrow is not in the right status for this action`. Show
`e.message` to the user. `explainError(err, logs)` works on raw RPC errors too.

## 8. Rules the frontend must keep

- The website **never holds funds or private keys**. It only builds instructions, and the
  user's wallet signs them.
- Always show the amount, the cluster, and the escrow/vault address before asking for a signature.
- Use the program id and cluster from the deploy hand-off. Don't mix devnet and mainnet values.
- The fee is fixed at 5% on-chain. The UI can display it but can't change it.

## Testing your integration locally

```bash
node --test client/test/client.test.mjs      # offline client checks
node client/test/e2e.localnet.mjs            # full flow on a throwaway local validator
```

`e2e.localnet.mjs` is the most complete working example of every call above.
