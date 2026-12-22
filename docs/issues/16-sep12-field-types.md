# More SEP-12 field types

**Complexity:** Medium

## Context

Real anchors ask for choices (`choices` on a field), optional fields and per-type field sets, and wallets must render them.

## Current behaviour

SEP-12 fields use `string`, `number`, `date` and `binary`, with no `choices` and one field set.

## What done looks like

- Fields with `choices`, optional fields, and different fields per customer `type` (for example individual and business).
- A scenario that asks for a field with choices; the hosted page renders it.
- SEP-12 responses validate against the current SEP-12 version.
- Tests added, documentation and `/docs` updated, `CHANGELOG.md` entry under Unreleased.
- Testnet only; no secrets or real personal data.

## Files to look at

- `packages/server/src/customers.ts`
- `packages/server/src/routes/sep12.ts`
- `apps/web/src/components/InteractiveFlow.tsx`

## How to test it

Server tests for each field kind; `npx @stellar/anchor-tests --seps 12` still passes.

Run the full checks from `CONTRIBUTING.md` before opening the pull request.
