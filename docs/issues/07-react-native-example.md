# React Native wallet example

**Complexity:** Medium

## Context

React Native wallets can reuse the JavaScript SDK but handle the interactive popup differently (in-app browser, deep links).

## Current behaviour

No React Native example; the popup and `postMessage` flow is only shown for web pages.

## What done looks like

- `examples/react-native` logs in, opens the hosted page in an in-app browser and follows the transaction with `on_change_callback` or polling.
- Its logic is tested with Jest against a sandbox started by the library.
- A README covers running it on a simulator and in CI.
- Tests added, documentation and `/docs` updated, `CHANGELOG.md` entry under Unreleased.
- Testnet only; no secrets or real personal data.

## Files to look at

- `apps/web/src/components/InteractiveFlow.tsx` (callbacks the hosted page sends)
- `packages/cli/src/library.ts`

## How to test it

Jest tests with `startSandbox()` pass in CI; manual run on an Android emulator documented with a screenshot.

Run the full checks from `CONTRIBUTING.md` before opening the pull request.
