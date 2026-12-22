# Claimable balance deposits

**Complexity:** High

## Context

SEP-24 lets an anchor send a deposit as a claimable balance when the account has no trustline and the wallet sent `claimable_balance_supported=true`. Wallets must then claim it.

## Current behaviour

The `missing_trustline` scenario waits in `pending_trust` and expires if no trustline appears. `claimable_balance_supported` is ignored, and `/sep24/info` reports `features.claimable_balances: false`.

## What done looks like

- When the wallet asks for it and the account has no SBX trustline, the deposit is sent as a claimable balance and the transaction carries `claimable_balance_id`.
- A scenario covers it, and a grading rule checks that the wallet claims the balance.
- Works for G... accounts; contract accounts are documented as unsupported if they are.
- Tests added, documentation and `/docs` updated, `CHANGELOG.md` entry under Unreleased.
- Testnet only; no secrets or real personal data.

## Files to look at

- `packages/server/src/processor.ts` (`pending_trust` handling)
- `packages/server/src/settlement/testnet.ts`
- `packages/engine/src/grading.ts`
- `packages/test-wallet/src/mistakes.ts`

## How to test it

A server test with the offline chain, and a live testnet test in `packages/server/test/testnet` that claims the balance.

Run the full checks from `CONTRIBUTING.md` before opening the pull request.
