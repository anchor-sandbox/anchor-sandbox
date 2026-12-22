# Architecture

AnchorSandbox is one Node.js process. It serves the SEP endpoints a wallet talks to, the
control API and web app a developer uses, and settles payments on Stellar testnet (or simulates
them offline). Everything a wallet does is recorded as observations, and grading turns those
observations into a report.

```mermaid
flowchart LR
  subgraph Wallet under test
    W[Wallet or its tests]
  end
  subgraph Developer
    B[Browser: inspector, scenarios, reports, docs]
    CI[CI: anchor-sandbox run, action, library]
  end
  subgraph "AnchorSandbox process (packages/server)"
    R[SEP routes<br/>SEP-1 10 45 12 24 38]
    H[Hosted pages<br/>/interactive/*]
    C[Control API<br/>/control/*]
    P[Processor<br/>status machine, scenarios, faults]
    REC[Recorder<br/>HTTP log, observations, live events]
    G[Grading<br/>packages/engine]
    S[(Store<br/>SQLite or PostgreSQL)]
    SET[Settlement<br/>testnet or offline]
  end
  subgraph Stellar testnet
    RPC[Soroban RPC]
    HZ[Horizon, Friendbot]
    SAC[SBX asset contract]
    WA[Web auth contract<br/>contracts/web-auth]
  end
  W -->|stellar.toml, auth, SEP-24| R
  W -->|popup or iframe| H
  W -->|SBX payments| SAC
  B --> C
  B -->|server-sent events| REC
  CI --> C
  R --> P
  H --> P
  C --> P
  P --> REC
  REC --> G
  P --> S
  REC --> S
  P --> SET
  SET -->|send SBX, read transfer events| RPC
  SET --> HZ
  R -->|simulate SEP-45 auth| WA
  P -->|signed callbacks| W
```

## Packages

| Package                  | Role                                                                                                                                                                                        |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/engine`        | Pure logic with no I/O: SEP-24 statuses and allowed moves, the 25 scenarios and their magic amounts, observation types, the 19 grading rules, and report rendering to JSON, HTML and JUnit. |
| `packages/server`        | Fastify app and everything with side effects: routes, sessions, the processor, settlement, storage, outbound HTTP.                                                                          |
| `packages/test-wallet`   | A wallet written against the standards, with a list of deliberate mistakes. Tests use it as the "correct wallet" and as "one broken wallet per rule".                                       |
| `packages/cli`           | The `anchor-sandbox` command and library, bundled with esbuild together with the web app and contract Wasm for npm.                                                                         |
| `apps/web`               | Next.js static export served by the same process: no separate frontend server.                                                                                                              |
| `contracts/web-auth`     | SEP-45 `web_auth_verify`, requiring the authorization of the account, the server and the client domain.                                                                                     |
| `contracts/test-account` | A minimal ed25519 contract account, so testnet tests can act as a C... wallet.                                                                                                              |

## A withdrawal, step by step

1. The wallet reads `/.well-known/stellar.toml` (SEP-1) and logs in with SEP-10, or SEP-45 for
   a contract account. The server records each step as an observation, such as
   `request`, `challenge`, `challenge_submitted` or `token_issued`.
2. It starts a withdrawal (`POST /sep24/transactions/withdraw/interactive`). The scenario is
   chosen in this order: magic amount, then the session's scenario. The processor creates the
   transaction in `incomplete` and returns the hosted page URL.
3. The user fills in the hosted page (fake data, prefilled on the hosted demo). The page reports
   back with `postMessage` or the wallet's callback URL, and the processor follows the
   scenario's plan: for a withdrawal it moves to `pending_user_transfer_start`. The
   destination account and memo (or a muxed `M...` address for a C... wallet) are on the
   transaction from the start, and a correct wallet still waits for this status to pay.
4. The wallet pays SBX on testnet. Settlement reads SAC `transfer` events (CAP-67) from RPC,
   matches the payment by memo or muxed id, and the processor continues: `pending_anchor`,
   then `completed`, or a refund, hold, expiry or error, as the scenario says. A second or
   wrong payment is recorded and returned.
5. Every status poll, payment and callback is an observation. The inspector shows them live
   over server-sent events.
6. `POST /control/reports` grades the observations of the current run. A rule passes or fails
   with evidence, or is "not tested" when no scenario in the run exercised it.

## Sessions

A local sandbox has one session. The hosted demo gives every visitor a private session (id and
token). A request is assigned to a session in this order: the account binding of the JWT's
account, the JWT's `sid`, the `X-Sandbox-Session` and `X-Sandbox-Token` headers, an `account`
parameter, then the visitor's address for a few minutes after their login. Sessions and all
their data are deleted 24 hours after last use.

## Storage

The store is a document table plus an event table, implemented for SQLite (Node's built-in
`node:sqlite`, used locally) and PostgreSQL (the hosted demo). Keys are kept in
`<data dir>/keys.json` or come from environment variables.

## Safety rails

- `network-guard.ts` refuses any passphrase but testnet's, at configuration time and again
  against what the RPC server reports. There is no override.
- `net.ts` blocks private, link-local and reserved addresses for callbacks and client domain
  lookups, checked on the address DNS returns, so DNS rebinding cannot reach them.
- The hosted demo limits requests per address (trusting exactly the configured number of
  proxies), caps SBX per session and refuses to start without HTTPS and a stable JWT secret.
