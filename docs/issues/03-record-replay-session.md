# Record and replay a session

**Complexity:** High

## Context

When a wallet fails a rule, a developer wants to keep the exact sequence of requests and responses, share it, and run the wallet against the same anchor behaviour later.

## Current behaviour

Every request and observation is stored per session (`/control/events`), but cannot be exported as a whole or replayed. Reports keep evidence only for their rules.

## What done looks like

- `GET /control/recording` exports a session's requests, responses, scenario changes and transactions as one JSON file, with secrets and tokens removed.
- `anchor-sandbox start --replay recording.json` serves the recorded responses for the same request sequence and reports where the wallet's requests differ.
- The inspector has Export and Import buttons with loading and error states.
- The recording format is documented and versioned.
- Tests added, documentation and `/docs` updated, `CHANGELOG.md` entry under Unreleased.
- Testnet only; no secrets or real personal data.

## Files to look at

- `packages/server/src/recorder.ts` (`redactHeaders`)
- `packages/server/src/routes/control.ts`
- `packages/cli/src/cli.ts`
- `apps/web/src/app/inspector`

## How to test it

A test records a test wallet deposit, replays it with the same wallet and gets the same statuses, then changes one request and expects a reported difference.

Run the full checks from `CONTRIBUTING.md` before opening the pull request.
