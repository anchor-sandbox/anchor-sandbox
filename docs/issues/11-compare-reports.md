# Compare two wallet reports

**Complexity:** Medium

## Context

After fixing a wallet, developers want to see which rules changed between two runs, for example on a pull request.

## Current behaviour

Reports are separate files with no comparison.

## What done looks like

- `anchor-sandbox report --compare old.json new.json` prints rules that got better, worse or stayed the same, and exits non-zero on regressions.
- `/report/<id>?compare=<id>` shows the same in the browser.
- The GitHub Action can compare against a report from the base branch.
- Tests added, documentation and `/docs` updated, `CHANGELOG.md` entry under Unreleased.
- Testnet only; no secrets or real personal data.

## Files to look at

- `packages/engine/src/report.ts`
- `packages/cli/src/cli.ts`
- `apps/web/src/app/report`
- `action/action.yml`

## How to test it

Engine tests for the comparison; CLI test with two fixture reports; Playwright test for the compare view.

Run the full checks from `CONTRIBUTING.md` before opening the pull request.
