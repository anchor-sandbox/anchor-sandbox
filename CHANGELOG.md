# Changelog

All notable changes are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow
[Semantic Versioning](https://semver.org/).

## [Unreleased]

The first version, 0.1.0, is prepared but not yet published to npm or as a Docker image.

### Added

- A fake anchor on Stellar testnet with its own SBX asset: SEP-1, SEP-10 (G..., M..., memos,
  client domains, multisig), SEP-45 for C... contract accounts through a deployed web auth
  contract, SEP-12, SEP-24 interactive deposits and withdrawals, and SEP-38 quotes for SEP-24.
- 25 scenarios chosen by config file, control API or magic amount, including refunds, holds,
  expiries, rate limiting, malformed responses, expired tokens, wrong networks and bad login
  challenges.
- Hosted interactive pages marked "Sandbox, no real money", with popup, postMessage and signed
  URL callbacks, and a status page behind `more_info_url`.
- A live inspector: every request, status change, payment and callback as it happens, with
  buttons to move a transaction by hand.
- Wallet reports with pass, fail or not tested for 19 rules, evidence, and a link to the SEP
  section, as HTML, JSON and JUnit XML.
- The `anchor-sandbox` command (`start`, `run`, `report`), a library for Vitest, a Docker image
  and a GitHub Action that fails on chosen rules.
- An offline mode that simulates payments and labels them so.
- A hosted demo mode: private sessions deleted 24 hours after last use, a request limit per
  address, a cap on SBX per session, and fake prefilled customer details.
- Refuses to start on any network but testnet, with no override.
