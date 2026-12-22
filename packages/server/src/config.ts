import { randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_SCENARIO, isScenarioId, type ScenarioId } from '@anchor-sandbox/engine';
import { TESTNET_PASSPHRASE, assertTestnet } from './network-guard.ts';

export interface SandboxConfig {
  port: number;
  host: string;
  /** Base URL wallets use, e.g. http://localhost:8000. */
  publicUrl: string;
  /** Home domain (host[:port]) used in stellar.toml, SEP-10 and SEP-45. */
  homeDomain: string;
  /** "testnet" settles for real on Stellar testnet; "offline" simulates every payment. */
  mode: 'testnet' | 'offline';
  networkPassphrase: string;
  rpcUrl: string;
  horizonUrl: string;
  friendbotUrl: string;
  dataDir: string;
  databaseUrl: string;
  /** Hosted demo: per-visitor sessions, 24-hour expiry, rate limits and caps. */
  hosted: boolean;
  jwtSecret: string;
  /** Optional directory with the static web export (inspector and hosted pages). */
  webDir?: string;
  defaultScenario: ScenarioId;
  timeScale: number;
  /** Secrets supplied by the environment instead of the data directory. */
  secrets: { signing?: string; issuer?: string; distribution?: string };
  webAuthContractId?: string;
  limits: {
    sessionTtlHours: number;
    /** Maximum SBX a hosted session may receive from deposits. */
    maxSbxPerSession: string;
    /** Requests per minute per IP on the hosted demo. */
    requestsPerMinute: number;
  };
  /**
   * Proxies in front of the server whose X-Forwarded-For entries are believed (the hosting
   * platform's edge). The client address is the entry that many hops from the server; entries
   * further left are client-supplied and ignored. Default 1 on the hosted demo, else 0.
   */
  trustProxyHops: number;
  logLevel: 'silent' | 'info' | 'debug';
}

export type ConfigInput = Partial<Omit<SandboxConfig, 'limits' | 'secrets'>> & {
  limits?: Partial<SandboxConfig['limits']>;
  secrets?: SandboxConfig['secrets'];
};

function envBool(v: string | undefined): boolean | undefined {
  if (v === undefined || v === '') return undefined;
  return ['1', 'true', 'yes', 'on'].includes(v.toLowerCase());
}

/** Build a configuration from explicit options, then environment variables, then defaults. */
export function loadConfig(
  input: ConfigInput = {},
  env: NodeJS.ProcessEnv = process.env,
): SandboxConfig {
  const passphrase =
    input.networkPassphrase ?? env.ANCHOR_SANDBOX_NETWORK_PASSPHRASE ?? TESTNET_PASSPHRASE;
  assertTestnet(passphrase);

  const port = input.port ?? Number(env.PORT ?? env.ANCHOR_SANDBOX_PORT ?? 8000);
  const host = input.host ?? env.ANCHOR_SANDBOX_HOST ?? '127.0.0.1';
  const publicUrl = (
    input.publicUrl ??
    env.ANCHOR_SANDBOX_PUBLIC_URL ??
    `http://localhost:${port}`
  ).replace(/\/$/, '');
  const homeDomain = input.homeDomain ?? env.ANCHOR_SANDBOX_DOMAIN ?? new URL(publicUrl).host;
  const offline = input.mode
    ? input.mode === 'offline'
    : (envBool(env.ANCHOR_SANDBOX_OFFLINE) ?? false);
  const dataDir =
    input.dataDir ?? env.ANCHOR_SANDBOX_DATA_DIR ?? join(homedir(), '.anchor-sandbox');
  const scenario = input.defaultScenario ?? env.ANCHOR_SANDBOX_SCENARIO ?? DEFAULT_SCENARIO;
  if (!isScenarioId(scenario)) throw new Error(`unknown scenario "${scenario}"`);
  const timeScale = input.timeScale ?? Number(env.ANCHOR_SANDBOX_TIME_SCALE ?? 1);
  if (!(timeScale >= 0) || !Number.isFinite(timeScale))
    throw new Error('time scale must be a non-negative number');

  const hosted = input.hosted ?? envBool(env.ANCHOR_SANDBOX_HOSTED) ?? false;
  if (hosted && !publicUrl.startsWith('https://')) {
    throw new Error(
      'the hosted demo must be served over HTTPS (SEP-1, SEP-10 and SEP-24 require it outside localhost)',
    );
  }
  const jwtSecret =
    input.jwtSecret ?? env.ANCHOR_SANDBOX_JWT_SECRET ?? randomBytes(32).toString('hex');
  if (hosted && !input.jwtSecret && !env.ANCHOR_SANDBOX_JWT_SECRET) {
    throw new Error(
      'ANCHOR_SANDBOX_JWT_SECRET must be set for the hosted demo so tokens survive restarts',
    );
  }

  const trustProxyHops =
    input.trustProxyHops ?? Number(env.ANCHOR_SANDBOX_TRUST_PROXY_HOPS ?? (hosted ? 1 : 0));
  if (!Number.isInteger(trustProxyHops) || trustProxyHops < 0)
    throw new Error('ANCHOR_SANDBOX_TRUST_PROXY_HOPS must be a whole number, 0 or more');

  return {
    port,
    host,
    trustProxyHops,
    publicUrl,
    homeDomain,
    mode: offline ? 'offline' : 'testnet',
    networkPassphrase: passphrase,
    rpcUrl: input.rpcUrl ?? env.ANCHOR_SANDBOX_RPC_URL ?? 'https://soroban-testnet.stellar.org',
    horizonUrl:
      input.horizonUrl ?? env.ANCHOR_SANDBOX_HORIZON_URL ?? 'https://horizon-testnet.stellar.org',
    friendbotUrl:
      input.friendbotUrl ?? env.ANCHOR_SANDBOX_FRIENDBOT_URL ?? 'https://friendbot.stellar.org',
    dataDir,
    databaseUrl: input.databaseUrl ?? env.DATABASE_URL ?? join(dataDir, 'sandbox.sqlite'),
    hosted,
    jwtSecret,
    webDir: input.webDir ?? env.ANCHOR_SANDBOX_WEB_DIR,
    defaultScenario: scenario,
    timeScale,
    secrets: {
      signing: input.secrets?.signing ?? env.ANCHOR_SANDBOX_SIGNING_SECRET,
      issuer: input.secrets?.issuer ?? env.ANCHOR_SANDBOX_ISSUER_SECRET,
      distribution: input.secrets?.distribution ?? env.ANCHOR_SANDBOX_DISTRIBUTION_SECRET,
    },
    webAuthContractId: input.webAuthContractId ?? env.ANCHOR_SANDBOX_WEB_AUTH_CONTRACT_ID,
    limits: {
      sessionTtlHours: input.limits?.sessionTtlHours ?? 24,
      maxSbxPerSession:
        input.limits?.maxSbxPerSession ?? env.ANCHOR_SANDBOX_MAX_SBX_PER_SESSION ?? '1000',
      requestsPerMinute:
        input.limits?.requestsPerMinute ?? Number(env.ANCHOR_SANDBOX_REQUESTS_PER_MINUTE ?? 300),
    },
    logLevel:
      input.logLevel ?? ((env.ANCHOR_SANDBOX_LOG_LEVEL as SandboxConfig['logLevel']) || 'info'),
  };
}

/** Whether `homeDomain` is a loopback host, where plain HTTP is allowed. */
export function isLocalDomain(homeDomain: string): boolean {
  const host = homeDomain.replace(/:\d+$/, '');
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
}
