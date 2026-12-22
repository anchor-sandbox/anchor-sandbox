# Load test and published limits

**Complexity:** Medium

## Context

The hosted demo needs known limits: how many visitors and transactions one instance handles, and what the defaults for rate limit and SBX cap should be.

## Current behaviour

Rate limit and SBX cap defaults (300 requests per minute, 1000 SBX) are chosen, not measured. No load test exists.

## What done looks like

- A load test script (for example with k6 or autocannon) for offline mode covering login, transfers and polling.
- Measured numbers for one instance with SQLite and with PostgreSQL in `docs/LIMITS.md`.
- Defaults adjusted if the numbers say so.
- Tests added, documentation and `/docs` updated, `CHANGELOG.md` entry under Unreleased.
- Testnet only; no secrets or real personal data.

## Files to look at

- `packages/server/src/faults.ts` (`IpLimiter`)
- `packages/server/src/config.ts`
- `docs/DEPLOYMENT.md`

## How to test it

Run the script against `pnpm dev --offline` and the Docker image with PostgreSQL; commit the results with the machine description.

Run the full checks from `CONTRIBUTING.md` before opening the pull request.
