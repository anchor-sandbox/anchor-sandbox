import { sep45Enabled } from './sep45.ts';
import type { FastifyInstance } from 'fastify';
import type { Ctx } from '../context.ts';

function q(s: string): string {
  return JSON.stringify(s);
}

export function renderToml(ctx: Ctx): string {
  const u = ctx.config.publicUrl;
  return `# AnchorSandbox: a deliberately misbehaving test anchor.
# Sandbox, no real money. Stellar testnet only, unaudited.
VERSION="2.7.0"
NETWORK_PASSPHRASE=${q(ctx.config.networkPassphrase)}
SIGNING_KEY=${q(ctx.keys.signing.publicKey())}
WEB_AUTH_ENDPOINT=${q(`${u}/auth`)}
${sep45Enabled(ctx) ? `WEB_AUTH_FOR_CONTRACTS_ENDPOINT=${q(`${u}/auth/contracts`)}\nWEB_AUTH_CONTRACT_ID=${q(ctx.webAuthContractId)}\n` : ''}KYC_SERVER=${q(`${u}/sep12`)}
TRANSFER_SERVER_SEP0024=${q(`${u}/sep24`)}
ANCHOR_QUOTE_SERVER=${q(`${u}/sep38`)}
ACCOUNTS=[${q(ctx.keys.distribution.publicKey())}, ${q(ctx.keys.issuer.publicKey())}]

[DOCUMENTATION]
ORG_NAME="AnchorSandbox (testnet sandbox, no real money)"
ORG_URL=${q(u)}
ORG_DESCRIPTION="A fake deposit and withdrawal provider for testing Stellar wallets. Nothing here has value."

[[CURRENCIES]]
code="SBX"
issuer=${q(ctx.sbx.issuer)}
status="test"
display_decimals=2
name="Sandbox Dollar"
desc="Test asset issued by AnchorSandbox on Stellar testnet. Worthless by design."
is_asset_anchored=true
anchor_asset_type="fiat"
anchor_asset="USD"
`;
}

export async function tomlRoutes(app: FastifyInstance, ctx: Ctx): Promise<void> {
  app.get('/.well-known/stellar.toml', { config: { sep: true } }, async (_req, reply) => {
    reply
      .header('content-type', 'text/plain; charset=utf-8')
      .header('access-control-allow-origin', '*');
    return renderToml(ctx);
  });
}
