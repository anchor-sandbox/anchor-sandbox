# Mobile money hosted page style, labelled fake

**Complexity:** Medium

## Context

Anchors in many markets pay out to mobile money rather than bank accounts. Wallets need to see that the hosted form, fields and messages can differ.

## Current behaviour

The hosted pages ask for fake bank details only.

## What done looks like

- A per-transaction or per-scenario option shows a mobile money form (provider, phone number) that is clearly labelled fake, with an obviously fake prefilled number.
- SEP-12 fields and SEP-38 delivery methods include a mobile money option.
- No real provider names or logos.
- Tests added, documentation and `/docs` updated, `CHANGELOG.md` entry under Unreleased.
- Testnet only; no secrets or real personal data.

## Files to look at

- `apps/web/src/components/InteractiveFlow.tsx`
- `packages/server/src/routes/interactive.ts`
- `packages/server/src/routes/sep38.ts`

## How to test it

Playwright test completing a withdrawal through the mobile money form; check the fake labels are visible on a phone screen.

Run the full checks from `CONTRIBUTING.md` before opening the pull request.
