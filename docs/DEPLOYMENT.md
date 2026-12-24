# Deployment

How to run the hosted demo, and how the npm package, Docker image and GitHub Action are
released. Testnet only, unaudited.

## Hosted demo

### What it needs

- A container host. Always-on is best. A free tier that sleeps idle services also works:
  scenario timers and the settlement cursor are kept in the database and resume when the
  service wakes, at the cost of a slow first request after a quiet spell.
- PostgreSQL.
- HTTPS on its own host name, with the app at the root: wallets fetch
  `https://<host>/.well-known/stellar.toml`, and SEP-1, SEP-10 and SEP-24 require HTTPS outside
  localhost. The sandbox refuses to start in hosted mode with a non-HTTPS public URL.

### Where it runs

<https://anchor-sandbox.onrender.com> runs on Render's free tier: a web service built from this
repository's `Dockerfile` (health check `/health`) and a free Render PostgreSQL database in the
same region. Render builds from the public repository URL, so a push does not redeploy it:
start a deploy from the Render dashboard or with `render deploys create <service-id>`.

The free instance sleeps after 15 minutes without traffic. Render's free databases expire 30
days after creation (this one on 2027-01-23); before then, move `DATABASE_URL` to a new
database. The keys stay in the host's environment variables, so the accounts and contracts are
found again; only visitor sessions, which expire within 24 hours anyway, are lost.

### Configuration

| Variable                                                                                              | Value                                                                                                                                     |
| ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `ANCHOR_SANDBOX_HOSTED`                                                                               | `true`                                                                                                                                    |
| `ANCHOR_SANDBOX_PUBLIC_URL`                                                                           | `https://<host>`                                                                                                                          |
| `ANCHOR_SANDBOX_JWT_SECRET`                                                                           | 32 random bytes in hex (`openssl rand -hex 32`). Required, so tokens survive restarts.                                                    |
| `DATABASE_URL`                                                                                        | `postgres://...`                                                                                                                          |
| `ANCHOR_SANDBOX_SIGNING_SECRET`, `ANCHOR_SANDBOX_ISSUER_SECRET`, `ANCHOR_SANDBOX_DISTRIBUTION_SECRET` | Testnet secret keys (below). Or mount a persistent volume at `/data` instead.                                                             |
| `PORT`                                                                                                | Set by most platforms; wins over `ANCHOR_SANDBOX_PORT`. The image listens on `0.0.0.0:8000` by default.                                   |
| `ANCHOR_SANDBOX_TRUST_PROXY_HOPS`                                                                     | `1` (the default when hosted) behind the platform's edge proxy; `2` behind a CDN and an edge; `0` if the container is reachable directly. |
| `ANCHOR_SANDBOX_REQUESTS_PER_MINUTE`                                                                  | Per visitor address. Default `300`.                                                                                                       |
| `ANCHOR_SANDBOX_MAX_SBX_PER_SESSION`                                                                  | Default `1000`.                                                                                                                           |

Set these as the host's secret environment variables. Never commit them.

Without the three keys and without a volume, every new container creates new keys, a new SBX
issuer and a new web auth contract, and earlier transactions no longer match. Generate the keys
once, with no network needed:

```bash
node packages/cli/src/bin.ts start --offline --data-dir ./hosted-keys --port 0
```

Stop it with Ctrl+C. `hosted-keys/keys.json` (mode 600) holds `signing`, `issuer` and
`distribution`. Copy them into the host's secrets, then delete the folder. On first start the
sandbox funds the accounts with Friendbot, issues SBX and deploys the contracts. Their IDs are
kept in the database and reused on every restart. After a testnet reset it sets everything up
again.

### Run the image

```bash
docker build -t anchor-sandbox .
```

```bash
docker run -d --name anchor-sandbox -p 8000:8000 \
  -e ANCHOR_SANDBOX_HOSTED=true \
  -e ANCHOR_SANDBOX_PUBLIC_URL=https://sandbox.example.org \
  -e ANCHOR_SANDBOX_JWT_SECRET=... \
  -e DATABASE_URL=postgres://... \
  -e ANCHOR_SANDBOX_SIGNING_SECRET=... \
  -e ANCHOR_SANDBOX_ISSUER_SECRET=... \
  -e ANCHOR_SANDBOX_DISTRIBUTION_SECRET=... \
  anchor-sandbox start
```

Point the platform's health check at `GET /health`, which answers
`{"ok":true,"mode":"testnet"}`. The image also has a Docker `HEALTHCHECK`.

This was verified on 2026-12-22 with the image built from this repository, in hosted testnet
mode against PostgreSQL 16: the first start funded the accounts and deployed the SBX asset
contract and the web auth contract; a second container started with the keys as environment
variables reported "testnet accounts, SBX and its contracts were already set up" and served the
same signing key and web auth contract ID. HTTPS was not part of that check; on a platform it
comes from the platform's edge.

### What the hosted mode does

- Gives every visitor a private session; nothing is shared between visitors.
- Deletes a session and all its data 24 hours after it was last used (checked every 10
  minutes).
- Limits requests per visitor address, answering 429 with `Retry-After`.
- Caps the SBX each session can receive from deposits.
- Prefills fake customer details and tells people not to enter real ones.
- Blocks callbacks and client domain lookups to private network addresses.

### Updating

Build and deploy the new image. Sessions, keys and contract IDs live in PostgreSQL and the
host's secrets, so a redeploy keeps them. A schema change is applied on start
(`CREATE TABLE IF NOT EXISTS`).

## Releases

Nothing is published yet. Each release needs the maintainer's approval first.

### npm package `anchor-sandbox`

```bash
pnpm install --frozen-lockfile
stellar contract build
pnpm build
pnpm --filter anchor-sandbox pack
```

`pnpm build` bundles the command and library, copies the web export to `packages/cli/web` and
the contract Wasm to `packages/cli/wasm`, and fails if the Wasm is missing. Check the tarball
by installing it in an empty folder and running `npx anchor-sandbox start --offline`. Then,
from `packages/cli`, with an npm account that owns the name:

```bash
npm publish --access public
```

### Docker image

CI builds the image on every push. To publish it, tag and push it to a registry, for example
GitHub Container Registry under the repository's organisation.

### GitHub Action

The action lives in `action/` and installs the npm package named by its `package` input
(default `anchor-sandbox@0.1.0`), so publish the npm package first. Then tag the release
(`v0.1.0`) and move the `v0` tag to it, so `uses: anchor-sandbox/anchor-sandbox/action@v0` resolves.

### Testnet deployment record

```bash
scripts/deploy-testnet.sh --e2e
```

Deploys the web auth contract with the `anchor-sandbox-deployer` identity of the Stellar CLI,
runs the live end-to-end tests, and writes `deployments/testnet.json`, the only source for
addresses and hashes in the README. Run it again after a testnet reset.
