import { Networks } from '@stellar/stellar-sdk';

export const TESTNET_PASSPHRASE = Networks.TESTNET;
export const PUBLIC_PASSPHRASE = Networks.PUBLIC;

export class PublicNetworkRefused extends Error {
  constructor(detail: string) {
    super(`AnchorSandbox runs on Stellar testnet only and will not start: ${detail}`);
    this.name = 'PublicNetworkRefused';
  }
}

/**
 * Refuse anything that is not testnet. There is deliberately no option to override this:
 * the sandbox hands out keys and sends payments without a human in the loop.
 */
export function assertTestnet(passphrase: string): void {
  if (passphrase !== TESTNET_PASSPHRASE) {
    throw new PublicNetworkRefused(
      `network passphrase is "${passphrase}", expected "${TESTNET_PASSPHRASE}"`,
    );
  }
}

/** Check what an RPC server says about itself before trusting it. */
export async function assertRpcIsTestnet(
  getNetwork: () => Promise<{ passphrase: string }>,
): Promise<void> {
  const { passphrase } = await getNetwork();
  if (passphrase !== TESTNET_PASSPHRASE) {
    throw new PublicNetworkRefused(`the RPC server reports network "${passphrase}"`);
  }
}
