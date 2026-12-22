# SEP-31 cross-border payments

**Complexity:** High

## Context

SEP-31 lets a sending anchor pay a receiving anchor on behalf of a customer. Sending anchors and payment apps need a misbehaving receiving anchor as much as wallets do.

## Current behaviour

No `DIRECT_PAYMENT_SERVER`, no SEP-31 endpoints. SEP-38 refuses the `sep31` context, which also costs 8 SDF SEP-38 checks.

## What done looks like

- `DIRECT_PAYMENT_SERVER` in `stellar.toml` and SEP-31 `/info`, `POST /transactions`, `GET /transactions/:id`, `PUT /transactions/:id/callback` for SBX.
- Sender and receiver customers through SEP-12 with `type` values, including `pending_customer_info_update` and `pending_transaction_info_update`.
- SEP-38 accepts `sep31`; a quote can fund a SEP-31 transaction.
- Scenarios for refunds, errors and expiry apply to SEP-31 transactions, and the inspector shows them.
- SDF's anchor-tests passes `--seps 31` and its SEP-38 checks with context `sep31`; `docs/SEP_COVERAGE.md` is updated.
- Tests added, documentation and `/docs` updated, `CHANGELOG.md` entry under Unreleased.
- Testnet only; no secrets or real personal data.

## Files to look at

- `packages/server/src/routes/sep24.ts`
- `packages/server/src/routes/sep12.ts` and `packages/server/src/customers.ts`
- `packages/server/src/routes/sep38.ts`
- `packages/server/src/processor.ts`
- `apps/web/src/components/TransactionCard.tsx`

## How to test it

Add `packages/server/test/sep31.test.ts`. Run `npx @stellar/anchor-tests --seps 31 38` with a `31` config section (see that tool's README) and record the result.

Run the full checks from `CONTRIBUTING.md` before opening the pull request.
