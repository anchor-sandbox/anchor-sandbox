# Language parameter support in hosted pages

**Complexity:** Medium

## Context

SEP-24 passes `lang` so the hosted page can match the wallet's language. Wallets should be able to test that they send it and that pages honour it.

## Current behaviour

`lang` is accepted and stored, but the hosted pages are English only.

## What done looks like

- Hosted pages and messages available in at least English and one more language, chosen by `lang`, falling back to English.
- The transaction `message` follows `lang`.
- Missing translations are caught by a test.
- Tests added, documentation and `/docs` updated, `CHANGELOG.md` entry under Unreleased.
- Testnet only; no secrets or real personal data.

## Files to look at

- `apps/web/src/components/InteractiveFlow.tsx`
- `packages/server/src/routes/sep24.ts` (where `lang` is parsed)
- `packages/server/src/processor.ts` (messages)

## How to test it

Playwright test opening the interactive URL with `lang=es` and checking the translated texts; a unit test that every key exists in every language.

Run the full checks from `CONTRIBUTING.md` before opening the pull request.
