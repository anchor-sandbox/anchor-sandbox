# Decisions

Choices made while building AnchorSandbox, with the reason for each. Newest last.

## Stack

**Node.js 22.18+ running TypeScript directly.** Node strips types natively, so the server,
engine and test wallet run from source with no build step (`pnpm dev`), and workspace packages
point at `src/index.ts`. Only the npm package is bundled (esbuild), so users need no
TypeScript tooling.

**Fastify 5, pnpm 10 workspaces, Vitest, ESLint 9 flat config, Prettier.** Common, current and
quick to run in CI.

**SQLite through Node's built-in `node:sqlite` locally, PostgreSQL for the hosted demo.** A
local sandbox needs no database server and no native module. The hosted demo needs a database
that survives redeploys. Both implement the same small document and event store, and the store
tests run against both.

**`@stellar/stellar-sdk` 17 and `soroban-sdk` 30, Stellar CLI 30.1.0, Rust 1.97 with
`wasm32v1-none`.** The current releases when this was built. Stellar tooling changed
recently, so APIs were checked in the installed package source and the SEP texts rather than
from memory.

**The web app is a Next.js static export served by the same process.** One port, one process,
one Docker image, and the npm package can carry the pages. The pages call the control API with
relative URLs, so the same build works locally, in Docker and on the hosted demo. Reports use
one exported page (`/report/_`) that the server serves for every `/report/<id>`.

**Stellar Wallets Kit is loaded only in the browser, on demand.** Its modules touch `window`;
a dynamic import keeps them out of the static export.

## Stellar

**Testnet only, with no override.** The sandbox gives out keys and sends payments without a
person in the loop. The passphrase is checked at configuration time and again against what the
RPC server reports. The config file has no network key at all, and unknown keys are refused.

**An own asset, SBX, issued fresh by every sandbox.** Every sandbox controls its supply, so
deposits never run dry and nothing pretends to be a real currency. SBX uses Stellar's 7 decimal
places; the fake fiat currency in SEP-38 quotes uses 2.

**Payments are detected through SAC transfer events from RPC.** CAP-67 events cover payments
from G... accounts and from C... contract accounts in the same way, including the muxed id in
`to_muxed_id`.

**The withdrawal destination is published as soon as the transaction exists.** SEP-24 allows
it, and the `sep24.withdraw_waits_for_transfer_start` rule can then catch wallets that pay too
early. G... wallets pay with an id memo; C... wallets cannot attach a memo, so they pay a muxed
`M...` address carrying the same id.

**Each sandbox deploys its own web auth contract.** SEP-45 requires that the contract trusts
the server's signing key. A shared contract would tie every sandbox to one key. The contract ID
is stored, reused on restart, redeployed after a testnet reset, and published in
`stellar.toml`. `deployments/testnet.json` records the one deployed by
`scripts/deploy-testnet.sh` together with its end-to-end run.

**SEP-45 only in testnet mode.** It needs the contract on chain for simulation. Offline mode says
so instead of faking it.

**SEP-38 quotes only for the `sep24` context.** SEP-24 is the only transfer protocol
implemented, so `sep6` and `sep31` are refused with a clear 400. This costs 9 checks in SDF's
anchor-tests (see [SEP_COVERAGE.md](SEP_COVERAGE.md)) and is honest about what exists.

**Scenario delays scale with a time factor, and so do token and quote lifetimes.** CI can run
every scenario ten times faster. Tokens (minimum 2 seconds) and quotes (minimum 5 seconds)
scale too, so "token expires midway" and "quote expires" still happen at the same point in a
fast run.

## Grading

**Observations, not wallet code.** The sandbox can only grade what it can see over HTTP and on
chain. Rules that need to look inside the wallet (for example whether it shows the anchor's
error message to the user) are marked as checked by hand and never pass or fail on their own.

**"Not tested" is not a failure.** A rule whose scenario did not run in this report is listed as
not tested, so a CI job fails only on what it actually exercised.

**One broken wallet per rule.** Each rule has a matching mistake in the test wallet. The grading
test runs a correct wallet, which must pass every observable rule, and each broken wallet, which
must fail exactly its rule and no other.

**Tolerances.** A poll interval under 1 second fails `sep24.polling_interval` only when it
happens more than twice; up to 2 polls after a final status are allowed; a bad login challenge
counts as refused when the wallet has not submitted it 3 seconds later. These keep honest
wallets from failing on timing noise.

## Hosted demo

**Private sessions, chosen in a fixed order.** A request belongs to: the session the JWT's
account is bound to, then the JWT's `sid`, then the `X-Sandbox-Session` and `X-Sandbox-Token`
headers, then an `account` parameter, then the visitor's address for five minutes after their
login. The account binding comes first so that a wallet that logged in before the visitor
claimed its account in the inspector follows the account.

**Sessions are deleted 24 hours after last use**, with all their transactions, customers and
events. Deleting active sessions after 24 hours from creation would interrupt people mid-test.

**The rate limit trusts exactly one proxy by default.** Platforms terminate TLS in an edge
proxy, so the socket address is the proxy's. `X-Forwarded-For` entries to the left of what the
edge added are written by the client, so only the configured number of hops is believed
(`ANCHOR_SANDBOX_TRUST_PROXY_HOPS`).

**Customer details are fake and prefilled.** Nobody should type real details into a demo; the
hosted pages say so.

**The hosted demo runs on Render's free tier.** It costs nothing to keep up, which suits a
sandbox with no revenue. Vercel was considered and rejected: it runs short serverless functions,
and the sandbox is one long-running process with settlement polling, scenario timers and
server-sent events. The free instance sleeps when idle; that is acceptable because timers and
the settlement cursor are stored and resume on wake.

## Packaging

**One npm package, `anchor-sandbox`, with a hand-written type declaration file.** It carries
the command, the library, the web export and the contract Wasm. The library surface is small
(`startSandbox`, `ControlClient`, `assertNoFailedRules`), so a hand-written `index.d.ts` is
clearer than generated types for the whole server. A type test checks that it matches the code.

**Port 0 picks a free port.** The library defaults to it so parallel test files never collide.
The public URL and home domain are rewritten to the real port once listening.

**`.env` is read by the command, and shell variables win over it.** Flags win over
`anchor-sandbox.toml`, which wins over environment variables, then defaults.

**The GitHub Action is a composite action around `anchor-sandbox run`.** No separate code to
maintain; it is exactly what users get from the command. CI tests it with the freshly packed
tarball.

**The Docker image builds the contracts and installs the packed npm package.** The image runs
what npm users run. In this build environment, outbound traffic goes through a TLS-inspecting
proxy, so the image was verified with a local variant that adds the proxy's CA and settings
after each `FROM`; the shipped Dockerfile has none of that, and CI builds it as is.

## Live testnet tests

**Tests that need live testnet run on a schedule, not on pull requests.** A testnet outage or
reset must not block contributions. The scheduled workflow runs G... and C... deposits and
withdrawals; `scripts/deploy-testnet.sh --e2e` records a run with its transaction hashes.

## Dependency updates

**Dependabot does not move the pinned toolchains.** Node 22 (`.nvmrc`, `engines`), Rust 1.97
(`rust-toolchain.toml`) and the `dtolnay/rust-toolchain` tag are kept in step by hand, because
each appears in several places and a change needs the contracts rebuilt and checked together.
`ed25519-dalek` stays on major 2, the version `soroban-sdk`'s test utilities use. Actions,
npm packages and other crates are updated through Dependabot pull requests as usual.
