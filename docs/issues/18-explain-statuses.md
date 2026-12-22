# Explain each status in plain language in the inspector

**Complexity:** Medium

## Context

Developers new to SEP-24 do not know what `pending_user_transfer_start` or `pending_trust` asks of their wallet.

## Current behaviour

`/control/info` returns one-line status descriptions, and the inspector shows status names only.

## What done looks like

- Each status in the timeline has a short plain explanation of what happened and what the wallet should do next, available on hover, focus and tap.
- Explanations link to the SEP-24 section.
- Screen readers announce them.
- Tests added, documentation and `/docs` updated, `CHANGELOG.md` entry under Unreleased.
- Testnet only; no secrets or real personal data.

## Files to look at

- `packages/engine/src/status.ts` (`STATUS_DESCRIPTIONS`)
- `apps/web/src/components/TransactionCard.tsx`
- `apps/web/src/components/ui.tsx` (`StatusBadge`)

## How to test it

Playwright test that focuses a status badge by keyboard and reads the explanation; check on a phone screen.

Run the full checks from `CONTRIBUTING.md` before opening the pull request.
