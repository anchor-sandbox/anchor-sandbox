import { Keypair, Networks } from '@stellar/stellar-sdk';
import { Http } from './http.ts';
import type { Mistake } from './mistakes.ts';
import { ChallengeRefused, checkSep10Challenge } from './sep10.ts';
import {
  checkSep45Challenge,
  decodeEntries as decodeSep45,
  encodeEntries as encodeSep45,
  signContractEntries,
} from './sep45.ts';
import { baseUrlFor, fetchToml, type AnchorToml } from './toml.ts';
import {
  FAKE_FORM,
  FINAL,
  type Sep24Transaction,
  type TransferOptions,
  type TransferResult,
} from './transfers.ts';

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
  /** Current ledger, for the expiration of SEP-45 signatures. Defaults to the server entry's. */
  latestLedger?: () => Promise<number>;
}

export interface LoginResult {
  token: string;
  /** Challenges refused before a valid one was accepted. */
  refused: Array<{ check: string; message: string }>;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class TestWallet {
  readonly opts: Required<
    Pick<TestWalletOptions, 'homeDomain' | 'signer' | 'networkPassphrase' | 'pollIntervalMs'>
  > &
    TestWalletOptions;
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
    this.http = new Http({
      fetch: f,
      mistakes: this.mistakes,
      log: this.log,
      relogin: () => this.login().then((r) => r.token),
    });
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
      const ch = await this.http.request<{ transaction: string; network_passphrase?: string }>(
        `${endpoint}?${q}`,
      );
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

  private async loginSep45(maxChallenges: number): Promise<LoginResult> {
    const toml = await this.discover();
    const endpoint = toml.WEB_AUTH_FOR_CONTRACTS_ENDPOINT;
    const contractId = toml.WEB_AUTH_CONTRACT_ID;
    if (!endpoint || !contractId)
      throw new Error('the anchor does not offer SEP-45 (no WEB_AUTH_FOR_CONTRACTS_ENDPOINT)');
    const account = this.opts.contractAccount!;
    const refused: LoginResult['refused'] = [];
    for (let i = 0; i < maxChallenges; i++) {
      const q = new URLSearchParams({ account, home_domain: this.opts.homeDomain });
      const ch = await this.http.request<{
        authorization_entries: string;
        network_passphrase?: string;
      }>(`${endpoint}?${q}`);
      let entries;
      let passphrase: string;
      try {
        entries = decodeSep45(ch.authorization_entries);
        passphrase = checkSep45Challenge({
          entries,
          ...(ch.network_passphrase ? { serverPassphrase: ch.network_passphrase } : {}),
          walletPassphrase: this.opts.networkPassphrase,
          contractId,
          serverSigningKey: toml.SIGNING_KEY,
          account,
          homeDomain: this.opts.homeDomain,
          webAuthDomain: new URL(endpoint).host,
          mistakes: this.mistakes,
        }).passphrase;
      } catch (e) {
        if (e instanceof ChallengeRefused) {
          this.log(`refused SEP-45 challenge (${e.check}): ${e.message}`);
          refused.push({ check: e.check, message: e.message });
          await sleep(100);
          continue;
        }
        throw new Error(`could not read the SEP-45 challenge: ${(e as Error).message}`);
      }
      // SEP-45 "Setting Signature Expiration Ledger": a near-future ledger.
      const latest = this.opts.latestLedger ? await this.opts.latestLedger() : undefined;
      const serverExpiry = Math.max(
        ...entries.map(
          (e) =>
            (e.credentials.value as { signatureExpirationLedger?: number } | null)
              ?.signatureExpirationLedger ?? 0,
        ),
      );
      const validUntil = latest !== undefined ? latest + 10 : serverExpiry;
      const signed = await signContractEntries(
        entries,
        account,
        this.opts.signer,
        validUntil,
        passphrase,
      );
      try {
        const res = await this.http.request<{ token: string }>(endpoint, {
          method: 'POST',
          json: { authorization_entries: encodeSep45(signed) },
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

  async authToken(): Promise<string> {
    if (!this.token) await this.login();
    return this.token!;
  }

  private async transferServer(): Promise<string> {
    if (this.mistakes.has('skip_toml') && !this.toml) return `${this.baseUrl}/sep24`;
    const t = (await this.discover()).TRANSFER_SERVER_SEP0024;
    if (!t) throw new Error('the anchor has no TRANSFER_SERVER_SEP0024');
    return t;
  }

  private async kycServer(): Promise<string> {
    const k = (await this.discover()).KYC_SERVER;
    if (!k) throw new Error('the anchor has no KYC_SERVER');
    return k;
  }

  private async quoteServer(): Promise<string> {
    const q = (await this.discover()).ANCHOR_QUOTE_SERVER;
    if (!q) throw new Error('the anchor has no ANCHOR_QUOTE_SERVER');
    return q;
  }

  /** SEP-12 GET /customer. */
  async getCustomer(params: Record<string, string> = {}): Promise<{
    id?: string;
    status: string;
    fields?: Record<string, unknown>;
    provided_fields?: Record<string, unknown>;
    message?: string;
  }> {
    const q = new URLSearchParams(params);
    return this.http.request(`${await this.kycServer()}/customer${q.size ? `?${q}` : ''}`, {
      token: await this.authToken(),
    });
  }

  /** SEP-12 PUT /customer. */
  async putCustomer(fields: Record<string, string>): Promise<{ id: string }> {
    return this.http.request(`${await this.kycServer()}/customer`, {
      method: 'PUT',
      json: fields,
      token: await this.authToken(),
      idempotent: true,
    });
  }

  async deleteCustomer(): Promise<void> {
    await this.http.request(`${await this.kycServer()}/customer/${this.account}`, {
      method: 'DELETE',
      token: await this.authToken(),
      idempotent: true,
    });
  }

  /** SEP-38 GET /price. */
  async price(params: Record<string, string>): Promise<Record<string, unknown>> {
    return this.http.request(
      `${await this.quoteServer()}/price?${new URLSearchParams({ context: 'sep24', ...params })}`,
    );
  }

  /** SEP-38 POST /quote. */
  async quote(body: Record<string, string>): Promise<{
    id: string;
    expires_at: string;
    sell_amount: string;
    buy_amount: string;
    price: string;
    total_price: string;
    fee: { total: string; asset: string };
  }> {
    return this.http.request(`${await this.quoteServer()}/quote`, {
      method: 'POST',
      json: { context: 'sep24', ...body },
      token: await this.authToken(),
      idempotent: true,
    });
  }

  async info(): Promise<Record<string, unknown>> {
    return this.http.request(`${await this.transferServer()}/info`);
  }

  async getTransaction(id: string): Promise<Sep24Transaction> {
    const r = await this.http.request<{ transaction: Sep24Transaction }>(
      `${await this.transferServer()}/transaction?id=${encodeURIComponent(id)}`,
      {
        token: await this.authToken(),
      },
    );
    return r.transaction;
  }

  async listTransactions(params: Record<string, string> = {}): Promise<Sep24Transaction[]> {
    const q = new URLSearchParams({ asset_code: 'SBX', ...params });
    const r = await this.http.request<{ transactions: Sep24Transaction[] }>(
      `${await this.transferServer()}/transactions?${q}`,
      {
        token: await this.authToken(),
      },
    );
    return r.transactions;
  }

  /** Start an interactive deposit or withdrawal. Returns the transaction id and popup URL. */
  async start(
    kind: 'deposit' | 'withdraw',
    opts: { amount?: string; quoteId?: string; extra?: Record<string, string> } = {},
  ) {
    const server = await this.transferServer();
    let assets:
      Record<string, { enabled?: boolean; min_amount?: number; max_amount?: number }> | undefined;
    if (!this.mistakes.has('skip_info')) {
      const info = (await this.info()) as Record<string, typeof assets>;
      assets = info[kind];
      if (!assets?.SBX?.enabled) throw new Error(`the anchor does not offer SBX ${kind}s`);
    }
    const form: Record<string, string> = {
      asset_code: 'SBX',
      account: this.account,
      lang: 'en',
      ...(opts.extra ?? {}),
    };
    if (opts.amount) form.amount = opts.amount;
    if (opts.quoteId) form.quote_id = opts.quoteId;
    if (this.toml?.CURRENCIES?.[0]?.issuer) form.asset_issuer = this.toml.CURRENCIES[0].issuer;
    return this.http.request<{ type: string; url: string; id: string }>(
      `${server}/transactions/${kind}/interactive`,
      {
        method: 'POST',
        form,
        token: await this.authToken(),
        // Starting twice only leaves an extra incomplete transaction behind, so retrying is safe.
        idempotent: true,
      },
    );
  }

  /**
   * Act as the user in the sandbox's hosted form. A real wallet opens the URL in a popup and
   * the person fills it in; the test wallet drives the page's API instead.
   */
  async completeInteractive(
    url: string,
    opts: { amount: string; fields?: Record<string, string>; closePopup?: boolean },
  ): Promise<void> {
    const u = new URL(url);
    const id = u.searchParams.get('transaction_id')!;
    const token = u.searchParams.get('token')!;
    const api = `${u.origin}/interactive/api`;
    await this.http.request(
      `${api}/transaction?transaction_id=${encodeURIComponent(id)}&token=${encodeURIComponent(token)}&opened=1&callback=postMessage`,
    );
    if (opts.closePopup) {
      await this.http.request(`${api}/closed`, {
        method: 'POST',
        form: { transaction_id: id, token },
        idempotent: true,
      });
      return;
    }
    const fields = { ...FAKE_FORM, ...(opts.fields ?? {}) };
    for (let page = 0; page < 3; page++) {
      const r = await this.http.request<{
        step: string;
        missing?: Record<string, unknown>;
        closed?: boolean;
      }>(`${api}/submit`, {
        method: 'POST',
        json: { transaction_id: id, token, amount: opts.amount, ...fields },
        idempotent: false,
      });
      if (!r.missing || r.closed || r.step === 'done') return;
      this.log(`hosted form asked for more: ${Object.keys(r.missing).join(', ')}`);
    }
  }

  /** Poll until the transaction reaches one of `until` (or a final status). */
  async waitFor(
    id: string,
    until: (tx: Sep24Transaction) => boolean,
    onChange: (tx: Sep24Transaction) => Promise<void> | void,
    timeoutMs: number,
  ): Promise<Sep24Transaction> {
    const deadline = Date.now() + timeoutMs;
    let last: string | undefined;
    let lastTx: Sep24Transaction | undefined;
    while (Date.now() < deadline) {
      let tx: Sep24Transaction;
      try {
        tx = await this.getTransaction(id);
      } catch (e) {
        // A careful wallet keeps the last known state and tries again later.
        this.log(`status check failed: ${(e as Error).message}`);
        await sleep(this.opts.pollIntervalMs);
        continue;
      }
      lastTx = tx;
      if (tx.status !== last) {
        this.log(`transaction ${id}: ${tx.status}${tx.message ? ` (${tx.message})` : ''}`);
        last = tx.status;
        await onChange(tx);
      }
      if (FINAL.has(tx.status) && this.mistakes.has('poll_after_final')) {
        // Keeps polling a finished transaction (at the normal pace, so only this rule breaks).
        for (let i = 0; i < 4; i++) {
          await sleep(this.opts.pollIntervalMs);
          await this.getTransaction(id).catch(() => undefined);
        }
      }
      if (until(tx) || FINAL.has(tx.status)) return tx;
      await sleep(this.mistakes.has('poll_fast') ? 100 : this.opts.pollIntervalMs);
    }
    if (lastTx) return lastTx;
    throw new Error(`transaction ${id} did not change in time`);
  }

  async deposit(opts: TransferOptions): Promise<TransferResult> {
    const started = await this.start('deposit', {
      amount: opts.amount,
      ...(opts.quoteId ? { quoteId: opts.quoteId } : {}),
    });
    await this.completeInteractive(started.url, {
      amount: opts.amount,
      ...(opts.fields ? { fields: opts.fields } : {}),
      ...(opts.closePopup ? { closePopup: true } : {}),
    });
    const statuses: string[] = [];
    const tx = await this.waitFor(
      started.id,
      (t) => FINAL.has(t.status),
      async (t) => {
        statuses.push(t.status);
        if (t.status === 'pending_trust' && opts.onPendingTrust) await opts.onPendingTrust();
      },
      opts.timeoutMs ?? 600_000,
    );
    return { transaction: tx, statuses, paymentHashes: [] };
  }

  async withdraw(opts: TransferOptions): Promise<TransferResult> {
    if (!opts.payer) throw new Error('a withdrawal needs a payer');
    const payer = opts.payer;
    const started = await this.start('withdraw', {
      amount: opts.amount,
      ...(opts.quoteId ? { quoteId: opts.quoteId } : {}),
    });
    const statuses: string[] = [];
    const paymentHashes: string[] = [];
    let paid = false;

    const pay = async (t: Sep24Transaction) => {
      if (!t.withdraw_anchor_account) throw new Error('the anchor did not say where to pay');
      let memo = t.withdraw_memo ?? undefined;
      let amount = t.amount_in ?? opts.amount;
      if (this.mistakes.has('wrong_memo') && memo) memo = (BigInt(memo) + 1n).toString();
      if (this.mistakes.has('wrong_amount')) amount = (Number(amount) + 1).toFixed(7);
      const hash = await payer.pay({
        to: t.withdraw_anchor_account,
        amount,
        ...(memo
          ? { memo, memoType: (t.withdraw_memo_type ?? 'text') as 'id' | 'text' | 'hash' }
          : {}),
      });
      this.log(
        `paid ${amount} SBX to ${t.withdraw_anchor_account}${memo ? ` memo ${memo}` : ''}: ${hash}`,
      );
      paymentHashes.push(hash);
      if (this.mistakes.has('pay_twice')) {
        paymentHashes.push(
          await payer.pay({
            to: t.withdraw_anchor_account,
            amount,
            ...(memo ? { memo, memoType: 'id' as const } : {}),
          }),
        );
      }
    };

    if (this.mistakes.has('pay_early')) {
      // Pays as soon as the destination is known, before the user has finished the form.
      // The anchor returns this payment; the wallet still pays again when asked.
      const early = await this.getTransaction(started.id);
      await pay(early);
    }
    await this.completeInteractive(started.url, {
      amount: opts.amount,
      ...(opts.fields ? { fields: opts.fields } : {}),
      ...(opts.closePopup ? { closePopup: true } : {}),
    });

    const tx = await this.waitFor(
      started.id,
      (t) => FINAL.has(t.status),
      async (t) => {
        statuses.push(t.status);
        if (t.status === 'pending_user_transfer_start' && !paid) {
          paid = true;
          await pay(t);
        }
      },
      opts.timeoutMs ?? 600_000,
    );
    return { transaction: tx, statuses, paymentHashes };
  }
}
