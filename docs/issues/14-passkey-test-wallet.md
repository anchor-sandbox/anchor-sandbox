# Passkey smart wallet in the test wallet

**Complexity:** High

## Context

Smart wallets on Stellar often use passkeys (secp256r1) for contract accounts. The test account contract checks only ed25519 signatures.

## Current behaviour

`contracts/test-account` verifies one ed25519 key; the test wallet signs SEP-45 entries with it.

## What done looks like

- A contract account that verifies secp256r1 (WebAuthn) signatures, deployed by the testnet tests.
- The test wallet can log in with SEP-45 and pay withdrawals with it.
- The web inspector can create such an account with a browser passkey, if the browser supports it.
- Tests added, documentation and `/docs` updated, `CHANGELOG.md` entry under Unreleased.
- Testnet only; no secrets or real personal data.

## Files to look at

- `contracts/test-account/src/lib.rs`
- `packages/test-wallet/src/contract-account.ts`
- `packages/test-wallet/src/sep45.ts`
- `packages/server/test/testnet`

## How to test it

`cargo test` for signature checks; a live testnet test doing a SEP-45 login and withdrawal with the passkey account.

Run the full checks from `CONTRIBUTING.md` before opening the pull request.
