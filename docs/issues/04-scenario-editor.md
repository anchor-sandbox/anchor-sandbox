# Scenario editor in the browser

**Complexity:** High

## Context

Scenarios are fixed in code. Developers want to build their own, for example a status path their real anchor uses, without changing AnchorSandbox.

## Current behaviour

25 built-in scenarios in `packages/engine/src/scenarios.ts`. The inspector can select them and move a transaction by hand, but not define new ones.

## What done looks like

- A page `/scenarios/new` to define a scenario: name, kind, a status path validated against the allowed SEP-24 moves, delays, messages and an optional magic amount.
- Custom scenarios are stored per session, selectable like built-in ones, and exportable as TOML that `anchor-sandbox.toml` can load.
- Invalid paths are refused with a message naming the illegal move.
- Keyboard and phone screen use work, with loading, empty and error states.
- Tests added, documentation and `/docs` updated, `CHANGELOG.md` entry under Unreleased.
- Testnet only; no secrets or real personal data.

## Files to look at

- `packages/engine/src/status.ts` (allowed moves)
- `packages/engine/src/scenarios.ts`
- `packages/server/src/config-file.ts`
- `apps/web/src/app/scenarios`

## How to test it

Engine tests for validation; a Playwright test that creates a scenario, runs a test wallet deposit through it and sees the custom path in the timeline.

Run the full checks from `CONTRIBUTING.md` before opening the pull request.
