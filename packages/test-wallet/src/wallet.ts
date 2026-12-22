import { Keypair, Networks } from '@stellar/stellar-sdk';
import { Http } from './http.ts';
import type { Mistake } from './mistakes.ts';
import { ChallengeRefused, checkSep10Challenge } from './sep10.ts';
import { baseUrlFor, fetchToml, type AnchorToml } from './toml.ts';

export interface TestWalletOptions {
  /** Anchor home domain, e.g. "localhost:8000". */
  homeDomain: string;
  /** Key that signs for the wallet. For a contract account, the key its __check_auth accepts. */
  signer: Keypair;
  /** Contract account (C...) to act as. When set, login uses SEP-45. */
  contractAccount?: string;
  /** SEP-10 memo for shared accounts. */
  memo?: string;
  networkPassphrase?: string;
  mistakes?: Mistake[];
  fetch?: typeof fetch;
  log?: (msg: string) => void;
  /** Delay between status checks. Default 2000 ms. */
  pollIntervalMs?: number;
}

export interface LoginResult {
  token: string;
  /** Challenges refused before a valid one was accepted. */
  refused: Array<{ check: string; message: string }>;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class TestWallet {
  readonly opts: Required<Pick<TestWalletOptions, 'homeDomain' | 'signer' | 'networkPassphrase' | 'pollIntervalMs'>> & TestWalletOptions;
  readonly mistakes: ReadonlySet<Mistake>;
  readonly http: Http;
  readonly log: (msg: string) => void;
  toml?: AnchorToml;
  token?: string;

  constructor(opts: TestWalletOptions) {
    this.opts = { networkPassphrase: Networks.TESTNET, pollIntervalMs: 2000, ...opts };
    this.mistakes = new Set(opts.mistakes ?? []);
    this.log = opts.log ?? (() => {});
    const f = opts.fetch ?? fetch;
    this.http = new Http({ fetch: f, mistakes: this.mistakes, log: this.log, relogin: () => this.login().then((r) => r.token) });
  }

  get fetchImpl(): typeof fetch {
    return this.opts.fetch ?? fetch;
  }

  /** The account this wallet authenticates as: C... for contract wallets, else G.../M.... */
  get account(): string {
    return this.opts.contractAccount ?? this.opts.signer.publicKey();
  }

  get isContract(): boolean {
    return this.opts.contractAccount !== undefined;
  }

  get baseUrl(): string {
    return baseUrlFor(this.opts.homeDomain);
  }

  async discover(): Promise<AnchorToml> {
    if (!this.toml) this.toml = await fetchToml(this.opts.homeDomain, this.fetchImpl);
    return this.toml;
  }

  sleep(ms: number): Promise<void> {
    return sleep(ms);
  }

  /** Log in with SEP-10 (G/M accounts) or SEP-45 (C accounts), refusing bad challenges. */
  async login(maxChallenges = 10): Promise<LoginResult> {
    if (this.isContract) return this.loginSep45(maxChallenges);
    return this.loginSep10(maxChallenges);
  }

  private async loginSep10(maxChallenges: number): Promise<LoginResult> {
    let endpoint: string;
    if (this.mistakes.has('skip_toml') && !this.toml) {
      endpoint = `${this.baseUrl}/auth`; // guessed instead of discovered
    } else {
      endpoint = (await this.discover()).WEB_AUTH_ENDPOINT;
    }
    const refused: LoginResult['refused'] = [];
    for (let i = 0; i < maxChallenges; i++) {
      const q = new URLSearchParams({ account: this.account, home_domain: this.opts.homeDomain });
      if (this.opts.memo) q.set('memo', this.opts.memo);
      const ch = await this.http.request<{ transaction: string; network_passphrase?: string }>(`${endpoint}?${q}`);
      const toml = await this.discover();
      let checked;
      try {
        checked = checkSep10Challenge({
          xdr: ch.transaction,
          ...(ch.network_passphrase ? { serverPassphrase: ch.network_passphrase } : {}),
          walletPassphrase: this.opts.networkPassphrase,
          serverSigningKey: toml.SIGNING_KEY,
          account: this.account,
          homeDomain: this.opts.homeDomain,
          webAuthDomain: new URL(toml.WEB_AUTH_ENDPOINT).host,
          ...(this.opts.memo ? { memo: this.opts.memo } : {}),
          mistakes: this.mistakes,
        });
      } catch (e) {
        if (e instanceof ChallengeRefused) {
          this.log(`refused SEP-10 challenge (${e.check}): ${e.message}`);
          refused.push({ check: e.check, message: e.message });
          await sleep(100);
          continue;
        }
        throw e;
      }
      checked.tx.sign(this.opts.signer);
      try {
        const res = await this.http.request<{ token: string }>(endpoint, {
          method: 'POST',
          json: { transaction: checked.tx.toEnvelope().toXdr('base64') },
          idempotent: true,
        });
        this.token = res.token;
        return { token: res.token, refused };
      } catch (e) {
        this.log(`token request failed: ${(e as Error).message}`);
        refused.push({ check: 'server_rejected', message: (e as Error).message });
      }
    }
    throw new Error(`could not log in after ${maxChallenges} challenges`);
  }

  private async loginSep45(_maxChallenges: number): Promise<LoginResult> {
    throw new Error('SEP-45 login is added with the contract account support');
  }

  async authToken(): Promise<string> {
    if (!this.token) await this.login();
    return this.token!;
  }
}
