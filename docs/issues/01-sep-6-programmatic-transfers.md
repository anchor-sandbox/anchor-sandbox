# SEP-6 programmatic deposits and withdrawals

**Complexity:** High

## Context

Many wallets and anchors still use SEP-6, where the wallet sends KYC fields through SEP-12 and calls `/deposit` and `/withdraw` directly instead of opening a hosted page. Wallets that support SEP-6 cannot be tested against AnchorSandbox today.

## Current behaviour

`stellar.toml` publishes no `TRANSFER_SERVER`. SEP-38 refuses the `sep6` context with a 400. SDF's anchor-tests cannot run its SEP-6 checks.

## What done looks like

- `TRANSFER_SERVER` in `stellar.toml`, and SEP-6 `/info`, `GET /deposit`, `GET /withdraw`, `/transaction` and `/transactions` for SBX, following the current SEP-6 version.
- The same scenarios drive SEP-6 transfers (statuses, refunds, holds, errors), including `pending_customer_info_update` through SEP-12.
- SEP-38 accepts the `sep6` context; `/deposit-exchange` and `/withdraw-exchange` use firm quotes.
- Grading rules that apply to SEP-6 are tagged with SEP-6 sections, and the test wallet can run SEP-6 transfers.
- SDF's `stellar-anchor-tests --seps 6` passes; the result is added to `docs/SEP_COVERAGE.md`.
- Tests added, documentation and `/docs` updated, `CHANGELOG.md` entry under Unreleased.
- Testnet only; no secrets or real personal data.

## Files to look at

- `packages/server/src/routes/sep24.ts` (the closest model)
- `packages/server/src/processor.ts`
- `packages/server/src/routes/toml.ts`
- `packages/server/src/routes/sep38.ts` (`checkContext`)
- `packages/engine/src/scenarios.ts`
- `packages/test-wallet/src/wallet.ts`

## How to test it

Add `packages/server/test/sep6.test.ts` running the test wallet through a deposit, a withdrawal and a KYC update. Run `pnpm test`, then `npx @stellar/anchor-tests --seps 6` against `pnpm dev` as described in `docs/SEP_COVERAGE.md`.

Run the full checks from `CONTRIBUTING.md` before opening the pull request.
