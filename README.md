# GNIST — CrowdSpark 2.0

Local-only collaboration pilot. Node.js 22+; no third-party runtime dependencies.

## Run

`npm test`

`npm start`

Open http://127.0.0.1:8787. To enable owner sign-in, create the ignored `data/owner-wallet` file locally containing only your public Solana address. Never enter a seed phrase or private key.

Includes message-signature authentication, wallet-bound invitations, role enforcement, project creation, revocation, and SQLite persistence. BASE integration exposes an authenticated, read-only health summary of explicitly configured loopback services. Set GNIST_BASE_CONTROL_PORT and GNIST_BASE_MEMORY_PORT in the local runtime environment; unset or invalid values disable the respective probes. No agent execution is enabled. No transactions, external invitations, or live payment integration.

This is a loopback-only prototype, not production-ready. Actual wallet extension compatibility, mobile support, TLS deployment, and independent security assessment remain unverified. Do not expose this server publicly.
