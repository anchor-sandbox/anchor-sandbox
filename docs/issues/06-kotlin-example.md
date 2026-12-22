# Kotlin wallet example

**Complexity:** Medium

## Context

Android wallets often use the Stellar Kotlin wallet SDK. An example lowers the cost of trying AnchorSandbox for them.

## Current behaviour

No Kotlin example.

## What done looks like

- `examples/kotlin` runs SEP-10 login and SEP-24 deposit and withdrawal against an offline sandbox with Gradle.
- A README explains local and CI use.
- A CI job runs it with `anchor-sandbox run` and the report has no failed rules.
- Tests added, documentation and `/docs` updated, `CHANGELOG.md` entry under Unreleased.
- Testnet only; no secrets or real personal data.

## Files to look at

- `packages/cli/README.md`
- `action/README.md`
- `packages/test-wallet/src/wallet.ts`

## How to test it

`anchor-sandbox run --offline -- ./gradlew test` passes locally and in CI; a deliberate mistake fails its rule.

Run the full checks from `CONTRIBUTING.md` before opening the pull request.
