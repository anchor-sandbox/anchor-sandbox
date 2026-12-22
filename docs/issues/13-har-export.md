# HAR export from the inspector

**Complexity:** Medium

## Context

Developers debug HTTP in browser dev tools and proxies, which read HAR files.

## Current behaviour

The live log shows requests and responses but cannot export them.

## What done looks like

- `GET /control/events.har` and an Export HAR button in the inspector produce a valid HAR 1.2 file of the session's HTTP log.
- Authorization headers and tokens are redacted as in the live log.
- The file opens in Chrome dev tools.
- Tests added, documentation and `/docs` updated, `CHANGELOG.md` entry under Unreleased.
- Testnet only; no secrets or real personal data.

## Files to look at

- `packages/server/src/recorder.ts`
- `packages/server/src/routes/control.ts`
- `apps/web/src/components/EventLog.tsx`

## How to test it

Validate the output against the HAR schema in a test; open it in Chromium with Playwright.

Run the full checks from `CONTRIBUTING.md` before opening the pull request.
