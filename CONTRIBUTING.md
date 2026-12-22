# Contributing to AnchorSandbox

Thank you for helping wallet developers test against misbehaving anchors. Every change keeps
AnchorSandbox on Stellar testnet: nothing may add a way to use the public network.

## Find something to work on

Open issues are listed on the repository's Issues tab. Each starter issue (their text is also
in [docs/issues](docs/issues)) says what done looks like, which files to read and how to test
it. Comment on an issue before starting so two people do not build the same thing.

## Set up

You need Node.js 22.18 or newer (see `.nvmrc`), pnpm 10, and for contracts Rust (pinned by
`rust-toolchain.toml`, with the `wasm32v1-none` target) and the Stellar CLI 30.

```bash
pnpm install
pnpm --filter @anchor-sandbox/web build
stellar contract build
pnpm dev --offline
```

`pnpm dev` runs the CLI straight from TypeScript; Node strips the types, so there is no build
step for the server packages. Open http://localhost:8000/inspector.

## Repository layout

| Path                     | What it is                                                                                         |
| ------------------------ | -------------------------------------------------------------------------------------------------- |
| `packages/engine`        | Status machine, scenarios, magic amounts, grading rules and reports. No I/O.                       |
| `packages/server`        | The anchor: Fastify routes for SEP-1, 10, 12, 24, 38 and 45, the control API, settlement, storage. |
| `packages/test-wallet`   | A scriptable wallet with deliberate mistakes, used by the tests and the grading suite.             |
| `packages/cli`           | The `anchor-sandbox` command and library (the npm package).                                        |
| `apps/web`               | Next.js static export: home, inspector, scenarios, reports, hosted pages, docs.                    |
| `contracts/web-auth`     | The SEP-45 web auth contract.                                                                      |
| `contracts/test-account` | A minimal contract account used in testnet tests of C... wallets.                                  |
| `action`                 | The GitHub Action.                                                                                 |

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains how a request flows through them.

## Checks

Run what CI runs before you open a pull request:

```bash
pnpm lint
pnpm typecheck
pnpm test
```

```bash
cargo fmt --all -- --check
cargo clippy --all-targets -- -D warnings
cargo test
```

```bash
pnpm --filter @anchor-sandbox/web build
pnpm e2e
```

`pnpm test` needs no network. Store tests also run against PostgreSQL when `TEST_DATABASE_URL`
is set. Tests on live testnet run with `pnpm test:testnet`, which CI runs on a schedule rather
than on pull requests.

## Adding a scenario

1. Add it to `packages/engine/src/scenarios.ts` with its title, behaviour, what a correct
   wallet does, and the rules it lets the report grade. Give it a magic amount if it applies to
   a single transfer.
2. Make the server behave that way (most scenarios are a plan of status steps; faults such as
   slow or malformed responses live in `packages/server/src/faults.ts`).
3. Add a test in `packages/server/test` that runs the test wallet through it.

## Adding a grading rule

Add it to `packages/engine/src/grading.ts` with a link to the exact SEP section, add a mistake
to `packages/test-wallet/src/mistakes.ts` that breaks only that rule, and extend
`packages/server/test/grading.test.ts`. A correct wallet must still pass every rule, and the
new mistake must fail exactly the new rule.

## Pull requests

- Keep each commit small and building; describe why in the message.
- Add a test for new behaviour, and update the README, `/docs` and CHANGELOG when users see a
  change. Documentation describes only what works.
- Never commit secrets, even testnet ones. Use `.env` (ignored) and `.env.example`.
- Never put an address, transaction hash or URL in the docs that you did not produce.

By contributing you agree that your work is released under the [MIT License](LICENSE) and you
follow the [Code of Conduct](CODE_OF_CONDUCT.md).
