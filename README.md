# AnchorSandbox

A fake Stellar anchor that runs locally, settles on testnet in its own SBX asset, misbehaves on purpose, and grades how well your wallet copes.

[![CI](https://github.com/anchor-sandbox/anchor-sandbox/actions/workflows/ci.yml/badge.svg)](https://github.com/anchor-sandbox/anchor-sandbox/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Stellar testnet only](https://img.shields.io/badge/Stellar-testnet%20only-orange.svg)](SECURITY.md)
[![Unaudited](https://img.shields.io/badge/security-unaudited-red.svg)](SECURITY.md)
[![Node.js 22.18+](https://img.shields.io/badge/node-%E2%89%A522.18-green.svg)](.nvmrc)
[![SDF anchor-tests: 71/71 for SEP-1, 10, 12, 24](https://img.shields.io/badge/stellar--anchor--tests-71%2F71%20SEP--1%2C10%2C12%2C24-brightgreen.svg)](docs/SEP_COVERAGE.md)

> **Sandbox, no real money. Stellar testnet, unaudited.** It refuses to start on any other
> network, and there is no option to change that.

## Live demo and testnet deployment

**Hosted demo: <https://anchor-sandbox.onrender.com/inspector>** (testnet, unaudited). No
install and no wallet needed: open the inspector, pick a scenario, and point a testnet wallet at
the home domain `anchor-sandbox.onrender.com`. Each visitor gets a private session, deleted 24
hours after last use. It runs on a free instance that sleeps when idle, so the first request
after a quiet spell can take about a minute.

Deployed by `scripts/deploy-testnet.sh --e2e` on 2026-12-22 at commit `28be94e`, recorded in
[deployments/testnet.json](deployments/testnet.json):

| What                                                                                                                | Testnet                                                                                                                                                                                                                                                                                                          |
| ------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SEP-45 web auth contract                                                                                            | [`CD34UOJLQ7B7LBLJDHZMEMDPTAVNCUYHOVZAG3M2FVMUBMDC7K5TXTKC`](https://stellar.expert/explorer/testnet/contract/CD34UOJLQ7B7LBLJDHZMEMDPTAVNCUYHOVZAG3M2FVMUBMDC7K5TXTKC) (deployed in [`7c2a73ec…`](https://stellar.expert/explorer/testnet/tx/7c2a73ec2005746a04bb5044224dce528c10f9b26463aa34a2919d6bbecc3ca8)) |
| SBX asset contract of that run's sandbox                                                                            | [`CBNTAHE574G64ZFIUN5XRHVCJUST3CZ5TSHH2PBTYQI7AINWM3CN4VSG`](https://stellar.expert/explorer/testnet/contract/CBNTAHE574G64ZFIUN5XRHVCJUST3CZ5TSHH2PBTYQI7AINWM3CN4VSG)                                                                                                                                          |
| Contract account (C...) used in the run                                                                             | [`CD3PMMRPDDK4QS4R6P2PBX7CVP7VJ75ZULBWBQHLYOZUF4PAH3UPC3H3`](https://stellar.expert/explorer/testnet/contract/CD3PMMRPDDK4QS4R6P2PBX7CVP7VJ75ZULBWBQHLYOZUF4PAH3UPC3H3)                                                                                                                                          |
| A real transaction: the contract account, logged in with SEP-45, pays a SEP-24 withdrawal to a muxed `M...` address | [`9fdf6191…`](https://stellar.expert/explorer/testnet/tx/9fdf61913f9a8d6b8697984850d09fcdd2520eafbe668c6676b6f0245d6564e1)                                                                                                                                                                                       |

The same run made a G... deposit ([`a0210467…`](https://stellar.expert/explorer/testnet/tx/a0210467bbf45a13a4b630bfb0df8330c6e741cd486bb70170cbadd336428e0f)),
a G... withdrawal with an id memo ([`511eae25…`](https://stellar.expert/explorer/testnet/tx/511eae2585932a0f84ecb779f7ec4b75fe0f2383d421e8ab11208cebc5946472))
and a C... deposit ([`83f090a3…`](https://stellar.expert/explorer/testnet/tx/83f090a3e80f10a98247527f306a49e9d4f2deb0278395a63f7508c4ed602c51)).
Testnet is reset from time to time; a running sandbox then sets itself up again.

## What it looks like

A withdrawal on testnet in the inspector: the scenario's status steps, the exact destination and
memo the wallet had to use, and the SBX payment it sent.

![Inspector showing a completed testnet withdrawal with its timeline and payment](docs/images/inspector.png)

The wallet report grades each rule as pass, fail or not tested, with evidence and a link to the
SEP section. It downloads as HTML, JSON or JUnit XML.

![Wallet report with passed and not tested rules](docs/images/report.png)

## How it differs

Stellar already has good tools for **anchors**: SDF's
[stellar-anchor-tests](https://github.com/stellar/stellar-anchor-tests) checks that an anchor
follows the SEPs, SDF's reference test anchor and the
[Anchor Platform](https://developers.stellar.org/platforms/anchor-platform) show a correct anchor, and
the [demo wallet](https://developers.stellar.org/docs/tools/developer-tools/anchor-tools) lets you walk through an
anchor by hand. Those behave correctly, which is what you want from a reference.

AnchorSandbox tests the other side, the **wallet**, and it does so by behaving badly on request:

- **25 scenarios** a real anchor rarely produces on cue: refunds, holds, expiries, KYC
  requests and rejections, stuck transfers, rate limits with `Retry-After`, slow and malformed
  responses, random 500s, tokens that expire midway, wrong networks, bad SEP-10 and SEP-45
  challenges, wrong memos, double payments, missing trustlines and closed popups.
- **Grading**: 19 rules, each tied to a SEP section, checked from what the wallet actually did
  over HTTP and on chain, and reported as HTML, JSON and JUnit for CI.
- **Your own copy**: it runs on your machine or in CI with its own asset, keys and contracts,
  so tests do not share state, and offline mode needs no network at all.
- **Contract accounts**: C... wallets log in with SEP-45 through a deployed web auth contract
  and pay muxed addresses, alongside G... and M... accounts with SEP-10.

It is not a real anchor and not a reference for building one: never use it for anything but
testing a wallet.

## Quick start

From a clean clone, with Node.js 22.18+ and pnpm 10:

```bash
pnpm install
```

```bash
pnpm --filter @anchor-sandbox/web build
```

```bash
pnpm dev
```

This funds new testnet keys with Friendbot, issues SBX, deploys the SBX asset contract and
prints the home domain to give your wallet (`localhost:8000`) and the inspector URL. For SEP-45
(contract accounts), build the contracts first with Rust and the Stellar CLI 30:

```bash
stellar contract build
```

Useful flags: `pnpm dev --offline` (no network, payments simulated and labelled so),
`--scenario stuck_pending`, `--time-scale 0.1` (ten times faster), `--port 8001`. Options can
also come from `anchor-sandbox.toml` or `.env` (see [.env.example](.env.example)).

Or run it in Docker, contracts included:

```bash
docker build -t anchor-sandbox .
```

```bash
docker run --rm -p 8000:8000 -v anchor-sandbox:/data anchor-sandbox start
```

Pick a scenario in the inspector, through `PUT /control/scenario`, or by starting a transfer for
a magic amount such as `10.04` (stuck pending, then completes). The `/docs` page lists them all.

### Grade a wallet in CI

```bash
node packages/cli/src/bin.ts run --offline --fail-on sep24.single_payment -- npm test
```

`run` starts a sandbox, runs your tests with `ANCHOR_SANDBOX_URL`, `ANCHOR_SANDBOX_HOME_DOMAIN`
and `ANCHOR_SANDBOX_CONTROL_URL` set, writes `report.json`, `report.html` and
`report.junit.xml`, and fails if the tests fail or a chosen rule fails. The
[GitHub Action](action/README.md) wraps the same command, and the library starts a sandbox
inside Vitest ([example](packages/cli/README.md#use-it-from-vitest)). The npm package
`anchor-sandbox` is prepared but not yet published; until it is, give the action a tarball
from `pnpm --filter anchor-sandbox pack`, as this repository's CI does.

## Architecture

```mermaid
flowchart LR
  W[Wallet under test] -->|SEP-1, 10, 45, 12, 24, 38| R[SEP routes]
  W -->|popup| H[Hosted pages]
  D[Developer: inspector, CI] --> C[Control API]
  R --> P[Processor: status machine, scenarios, faults]
  H --> P
  C --> P
  P --> REC[Recorder: observations, live events]
  REC --> G[Grading: 19 rules]
  G --> REP[Report: HTML, JSON, JUnit]
  P --> S[(SQLite or PostgreSQL)]
  P --> SET[Settlement]
  SET -->|SBX payments, transfer events| T[Stellar testnet]
  R -->|SEP-45 simulation| WA[Web auth contract]
  WA --- T
```

One Node.js process serves the SEP endpoints, the control API, the hosted pages and the web
app. More in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md); the reasons behind each choice are in
[docs/DECISIONS.md](docs/DECISIONS.md).

## Reference

### SEP endpoints

| Endpoint                                                                                                                          | SEP                                              |
| --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| `GET /.well-known/stellar.toml`                                                                                                   | SEP-1                                            |
| `GET, POST /auth`                                                                                                                 | SEP-10 for G... and M... accounts                |
| `GET, POST /auth/contracts`                                                                                                       | SEP-45 for C... contract accounts (testnet mode) |
| `GET, PUT /sep12/customer`, `DELETE /sep12/customer/:account`, `PUT /sep12/customer/callback`                                     | SEP-12                                           |
| `GET /sep24/info`, `POST /sep24/transactions/{deposit,withdraw}/interactive`, `GET /sep24/transaction`, `GET /sep24/transactions` | SEP-24                                           |
| `GET /sep38/info`, `/prices`, `/price`, `POST /sep38/quote`, `GET /sep38/quote/:id`                                               | SEP-38 (`sep24` context)                         |

Versions and SDF anchor-tests results: [docs/SEP_COVERAGE.md](docs/SEP_COVERAGE.md).

### Control API

| Endpoint                                                                              | Purpose                                                               |
| ------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `GET /control/info`                                                                   | Mode, keys, asset, contracts, URLs                                    |
| `GET /control/scenarios`, `PUT /control/scenario`                                     | List scenarios; select one with `{"scenario", "time_scale"}`          |
| `POST /control/sessions`, `GET /control/session`                                      | Hosted demo sessions (send `X-Sandbox-Session` and `X-Sandbox-Token`) |
| `GET /control/transactions[/:id]`, `POST /control/transactions/:id/advance`           | Inspect transactions; move one by hand                                |
| `POST /control/payments`                                                              | Offline mode: simulate the wallet's payment                           |
| `GET /control/events`, `GET /control/events/stream`                                   | Request log and observations; live as server-sent events              |
| `POST /control/runs`                                                                  | Start a new run to grade from                                         |
| `GET /control/rules`, `POST /control/reports`, `GET /api/reports/:id.{json,html,xml}` | Rules, grading, reports                                               |

### Command

`anchor-sandbox start`, `anchor-sandbox run [options] -- <command>` and
`anchor-sandbox report`; `--help` lists every option.

### Contracts

| Contract                 | Functions                                                                                                                                                                                                                         |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `contracts/web-auth`     | `__constructor(admin)`, `web_auth_verify(args)` requiring the authorization of the account, the server's signing key and, if present, the client domain account; `extend_ttl()`, `admin()`, `upgrade(new_wasm_hash)` (admin only) |
| `contracts/test-account` | A minimal ed25519 contract account (`__constructor(owner)`, `owner()`, `__check_auth`) used to test C... wallets                                                                                                                  |

## Tests

| Suite            | What it covers                                                                                                                                   | Command                                      |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------- |
| Engine           | Status machine, scenarios, magic amounts, grading rules, reports (582 tests)                                                                     | `pnpm --filter @anchor-sandbox/engine test`  |
| Server           | Every SEP endpoint, good and bad SEP-10 and SEP-45 logins, scenarios, hosted demo limits, private network blocking, SQLite and PostgreSQL stores | `pnpm --filter @anchor-sandbox/server test`  |
| Grading          | A correct wallet passes every rule; one broken wallet per rule fails exactly that rule                                                           | part of the server suite                     |
| CLI and library  | `start`, `run`, `report`, config file, `.env`, the Vitest example                                                                                | `pnpm --filter anchor-sandbox test`          |
| Contracts        | Web auth and test account authorization                                                                                                          | `cargo test`                                 |
| End to end       | Every page, the hosted popup with `postMessage`, the inspector, reports, hosted demo isolation, phone screens and keyboard use (Playwright)      | `pnpm e2e`                                   |
| Live testnet     | G... and C... deposits and withdrawals, SEP-45 login against the deployed contract                                                               | `pnpm test:testnet` (scheduled in CI)        |
| SDF anchor-tests | 71/71 for SEP-1, 10, 12, 24                                                                                                                      | [docs/SEP_COVERAGE.md](docs/SEP_COVERAGE.md) |

CI runs formatting, lint, types, unit tests, contract builds, the production build, the end to
end tests, the GitHub Action and the Docker image on every push and pull request. Live testnet
tests run on a schedule so a testnet problem never blocks a pull request.

## Known limits and security status

- **Testnet only and unaudited.** Never point it at real value. See [SECURITY.md](SECURITY.md).
- SEP-6 and SEP-31 are not built yet (starter issues 1 and 2), and SEP-38 quotes only for the `sep24` context, so 9 of
  SDF's 18 SEP-38 checks fail ([why](docs/SEP_COVERAGE.md#why-9-sep-38-checks-fail)).
- SEP-45 needs testnet mode: offline mode has no contract to simulate against.
- Grading sees only HTTP and the chain. Two rules (showing the anchor's error message, checking
  callback signatures) cannot be observed and are marked for checking by hand.
- Hosted pages are in English only, and SEP-12 supports `string`, `number`, `date` and
  `binary` fields.
- Load limits have not been measured yet.
- The hosted demo isolates visitors, deletes sessions 24 hours after last use, limits requests
  per address, caps SBX per session, uses fake prefilled customer details and blocks callbacks
  to private addresses.

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md). Starter issues, each with what done looks like and how
to test it, are open on the [Issues tab](https://github.com/anchor-sandbox/anchor-sandbox/issues)
(their text is also in [docs/issues](docs/issues)). Please follow the [Code of Conduct](CODE_OF_CONDUCT.md). Changes are listed in
[CHANGELOG.md](CHANGELOG.md).

MIT licence.
