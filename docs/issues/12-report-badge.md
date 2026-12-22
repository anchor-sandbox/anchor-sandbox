# Report badge for READMEs

**Complexity:** Medium

## Context

A wallet project could show its AnchorSandbox result in its README.

## Current behaviour

Reports are HTML, JSON and JUnit only.

## What done looks like

- `GET /api/reports/:id.svg` returns a badge with passed and failed counts.
- `anchor-sandbox run` writes `badge.svg` next to the reports so CI can publish it.
- Colours meet contrast guidelines; the badge says testnet.
- Tests added, documentation and `/docs` updated, `CHANGELOG.md` entry under Unreleased.
- Testnet only; no secrets or real personal data.

## Files to look at

- `packages/server/src/routes/reports.ts`
- `packages/engine/src/report.ts`
- `packages/cli/src/cli.ts`

## How to test it

Snapshot test of the SVG for passing and failing reports; CLI test that the file is written.

Run the full checks from `CONTRIBUTING.md` before opening the pull request.
