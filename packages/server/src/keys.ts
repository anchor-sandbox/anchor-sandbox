import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Keypair } from '@stellar/stellar-sdk';

export interface SandboxKeys {
  /** SIGNING_KEY: signs login challenges and callbacks; source of SEP-45 simulations. */
  signing: Keypair;
  /** Issues the SBX test asset. */
  issuer: Keypair;
  /** Holds SBX, sends deposits and receives withdrawals. */
  distribution: Keypair;
}

interface KeyFile {
  signing: string;
  issuer: string;
  distribution: string;
  createdAt: string;
  note: string;
}

/**
 * Load keys from explicit secrets, else from <dataDir>/keys.json, else create new ones.
 * These are testnet keys only; the file is written with mode 0600.
 */
export function loadOrCreateKeys(
  dataDir: string,
  secrets: { signing?: string; issuer?: string; distribution?: string },
): {
  keys: SandboxKeys;
  created: boolean;
} {
  if (secrets.signing && secrets.issuer && secrets.distribution) {
    return {
      keys: {
        signing: Keypair.fromSecret(secrets.signing),
        issuer: Keypair.fromSecret(secrets.issuer),
        distribution: Keypair.fromSecret(secrets.distribution),
      },
      created: false,
    };
  }
  const file = join(dataDir, 'keys.json');
  if (existsSync(file)) {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as KeyFile;
    return {
      keys: {
        signing: Keypair.fromSecret(secrets.signing ?? parsed.signing),
        issuer: Keypair.fromSecret(secrets.issuer ?? parsed.issuer),
        distribution: Keypair.fromSecret(secrets.distribution ?? parsed.distribution),
      },
      created: false,
    };
  }
  const keys: SandboxKeys = {
    signing: secrets.signing ? Keypair.fromSecret(secrets.signing) : Keypair.random(),
    issuer: secrets.issuer ? Keypair.fromSecret(secrets.issuer) : Keypair.random(),
    distribution: secrets.distribution
      ? Keypair.fromSecret(secrets.distribution)
      : Keypair.random(),
  };
  mkdirSync(dataDir, { recursive: true });
  const body: KeyFile = {
    signing: keys.signing.secret(),
    issuer: keys.issuer.secret(),
    distribution: keys.distribution.secret(),
    createdAt: new Date().toISOString(),
    note: 'Stellar TESTNET keys created by AnchorSandbox. Never use them on the public network.',
  };
  writeFileSync(file, JSON.stringify(body, null, 2) + '\n', { mode: 0o600 });
  return { keys, created: true };
}
