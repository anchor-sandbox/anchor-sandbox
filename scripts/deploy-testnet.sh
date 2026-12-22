#!/usr/bin/env bash
# Deploy AnchorSandbox's contracts to Stellar TESTNET and record the result in
# deployments/testnet.json. Repeatable: every run makes a fresh deployment.
#
#   scripts/deploy-testnet.sh            build, upload and deploy
#   scripts/deploy-testnet.sh --e2e      also run the live deposit/withdraw tests against it
#                                        and record their transaction hashes
#
# Needs: stellar CLI 30.x, Rust with the wasm32v1-none target, Node 22.18+, pnpm.
# The deployer key lives in the stellar CLI's own key store (identity "anchor-sandbox-deployer"),
# never in this repository. Testnet only: there is no way to point this at another network.
set -euo pipefail

cd "$(dirname "$0")/.."
NETWORK=testnet
PASSPHRASE="Test SDF Network ; September 2015"
RPC_URL="https://soroban-testnet.stellar.org"
IDENTITY=anchor-sandbox-deployer
OUT=deployments/testnet.json
RUN_E2E=0
for arg in "$@"; do
  case "$arg" in
    --e2e) RUN_E2E=1 ;;
    *) echo "unknown argument: $arg" >&2; exit 2 ;;
  esac
done

# Refuse anything that is not testnet, whatever the local stellar config says.
actual=$(curl -sf -X POST "$RPC_URL" -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"getNetwork"}' | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).result.passphrase))')
if [ "$actual" != "$PASSPHRASE" ]; then
  echo "refusing to deploy: $RPC_URL reports network \"$actual\", not testnet" >&2
  exit 1
fi

echo "==> building contracts"
stellar contract build
WEB_AUTH_WASM=target/wasm32v1-none/release/anchor_sandbox_web_auth.wasm
ACCOUNT_WASM=target/wasm32v1-none/release/anchor_sandbox_test_account.wasm

echo "==> deployer identity"
if ! stellar keys address "$IDENTITY" >/dev/null 2>&1; then
  stellar keys generate "$IDENTITY" --network "$NETWORK"
fi
DEPLOYER=$(stellar keys address "$IDENTITY")
# Fund the deployer only when testnet does not know it (new key, or after a testnet reset).
status=$(curl -s -o /dev/null -w '%{http_code}' "https://horizon-testnet.stellar.org/accounts/$DEPLOYER")
if [ "$status" = "404" ]; then
  stellar keys fund "$IDENTITY" --network "$NETWORK"
elif [ "$status" != "200" ]; then
  echo "Horizon answered $status for the deployer account" >&2
  exit 1
fi
echo "    $DEPLOYER"

LOG=$(mktemp)
trap 'rm -f "$LOG"' EXIT
run() { # run a stellar command, keep stderr (it carries the transaction hash) in $LOG
  "$@" 2> >(tee -a "$LOG" >&2)
}
# The last transaction hash the stellar CLI printed, or nothing (an upload it skipped has none).
last_tx() { awk 'match($0, /[0-9a-f]{64}/) { h = substr($0, RSTART, RLENGTH) } END { print h }' "$LOG"; }

echo "==> uploading the web auth contract"
: >"$LOG"
WEB_AUTH_HASH=$(run stellar contract upload --wasm "$WEB_AUTH_WASM" --source-account "$IDENTITY" --network "$NETWORK")
WEB_AUTH_UPLOAD_TX=$(last_tx)

echo "==> deploying the web auth contract (admin: deployer)"
: >"$LOG"
WEB_AUTH_ID=$(run stellar contract deploy --wasm-hash "$WEB_AUTH_HASH" --source-account "$IDENTITY" --network "$NETWORK" -- --admin "$DEPLOYER")
WEB_AUTH_DEPLOY_TX=$(last_tx)

echo "==> uploading the test contract account Wasm"
: >"$LOG"
ACCOUNT_HASH=$(run stellar contract upload --wasm "$ACCOUNT_WASM" --source-account "$IDENTITY" --network "$NETWORK")
ACCOUNT_UPLOAD_TX=$(last_tx)

E2E_FILE=$(mktemp)
if [ "$RUN_E2E" = 1 ]; then
  echo "==> live deposit and withdrawal tests (G... and C... wallets)"
  ANCHOR_SANDBOX_WEB_AUTH_CONTRACT_ID="$WEB_AUTH_ID" ANCHOR_SANDBOX_E2E_RECORD="$E2E_FILE" \
    pnpm --filter @anchor-sandbox/server test:testnet
fi

echo "==> writing $OUT"
WEB_AUTH_ID="$WEB_AUTH_ID" WEB_AUTH_HASH="$WEB_AUTH_HASH" WEB_AUTH_UPLOAD_TX="$WEB_AUTH_UPLOAD_TX" \
WEB_AUTH_DEPLOY_TX="$WEB_AUTH_DEPLOY_TX" ACCOUNT_HASH="$ACCOUNT_HASH" ACCOUNT_UPLOAD_TX="$ACCOUNT_UPLOAD_TX" \
DEPLOYER="$DEPLOYER" PASSPHRASE="$PASSPHRASE" RPC_URL="$RPC_URL" E2E_FILE="$E2E_FILE" OUT="$OUT" \
COMMIT="$(git rev-parse HEAD)" CLI="$(stellar --version | head -1)" node <<'NODE'
const fs = require('node:fs');
const e = process.env;
const e2e = fs.readFileSync(e.E2E_FILE, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const doc = {
  network: 'testnet',
  network_passphrase: e.PASSPHRASE,
  rpc_url: e.RPC_URL,
  note: 'Testnet, unaudited. Testnet is reset from time to time; a running sandbox redeploys its own web auth contract when this one is gone.',
  deployed_at: new Date().toISOString(),
  git_commit: e.COMMIT,
  stellar_cli: e.CLI,
  deployer: e.DEPLOYER,
  contracts: {
    web_auth: { contract_id: e.WEB_AUTH_ID, wasm_hash: e.WEB_AUTH_HASH, upload_tx: e.WEB_AUTH_UPLOAD_TX || null, deploy_tx: e.WEB_AUTH_DEPLOY_TX || null, admin: e.DEPLOYER },
    test_account: { wasm_hash: e.ACCOUNT_HASH, upload_tx: e.ACCOUNT_UPLOAD_TX || null },
  },
  e2e: e2e.length ? e2e : null,
};
fs.writeFileSync(e.OUT, JSON.stringify(doc, null, 2) + '\n');
console.log(JSON.stringify(doc.contracts, null, 2));
NODE
rm -f "$E2E_FILE"
echo "done: $OUT"
