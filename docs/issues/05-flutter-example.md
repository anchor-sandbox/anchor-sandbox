# Flutter wallet example

**Complexity:** Medium

## Context

Many Stellar wallets are built with Flutter. An example shows how to point the Stellar Flutter SDK at AnchorSandbox and grade it in CI.

## Current behaviour

There are no example wallets in other languages; the only wallet is the TypeScript test wallet.

## What done looks like

- `examples/flutter` logs in with SEP-10, runs a SEP-24 deposit and withdrawal against an offline sandbox and polls correctly.
- A README explains how to run it locally and with `anchor-sandbox run`.
- A CI job runs it with `anchor-sandbox run --fail-on ...` and the report has no failed rules.
- Tests added, documentation and `/docs` updated, `CHANGELOG.md` entry under Unreleased.
- Testnet only; no secrets or real personal data.

## Files to look at

- `packages/cli/README.md`
- `action/README.md`
- `packages/test-wallet/src/wallet.ts` (what a correct wallet does)

## How to test it

Run `anchor-sandbox run --offline -- flutter test` locally and in the new CI job; break one behaviour on purpose and see the matching rule fail.

Run the full checks from `CONTRIBUTING.md` before opening the pull request.
