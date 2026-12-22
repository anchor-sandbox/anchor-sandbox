/**
 * Live Stellar testnet: real SBX deposits and withdrawals for a classic G... wallet.
 * Run with `pnpm --filter @anchor-sandbox/server test:testnet`. Needs network access to
 * soroban-testnet.stellar.org, horizon-testnet.stellar.org and friendbot.stellar.org.
 * Set ANCHOR_SANDBOX_E2E_RECORD=<file> to append the transaction hashes to a JSON file.
 */
import { appendFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Keypair, Networks } from '@stellar/stellar-sdk';
import { TestnetAccount, TestnetContractAccount } from '@anchor-sandbox/test-wallet';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createSandbox, findWasm, type Sandbox } from '../../src/index.ts';
import { HOME, json, wallet } from '../helpers.ts';

const RPC = 'https://soroban-testnet.stellar.org';
let sb: Sandbox;
let dir: string;

function record(kind: string, data: Record<string, unknown>) {
  const file = process.env.ANCHOR_SANDBOX_E2E_RECORD;
  if (file)
    appendFileSync(file, `${JSON.stringify({ kind, at: new Date().toISOString(), ...data })}\n`);
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'anchor-sandbox-testnet-'));
  sb = await createSandbox({
    mode: 'testnet',
    databaseUrl: join(dir, 'db.sqlite'),
    dataDir: dir,
    publicUrl: `http://${HOME}`,
    jwtSecret: 'testnet-e2e-secret-testnet-e2e-secret',
    logLevel: 'silent',
  });
  record('setup', {
    steps: sb.setupSteps,
    issuer: sb.ctx.sbx.issuer,
    distribution: sb.ctx.keys.distribution.publicKey(),
    sac: sb.ctx.sbx.contractId,
  });
  await json(sb, 'PUT', '/control/scenario', { scenario: 'successful_deposit', time_scale: 0.1 });
}, 180_000);

afterAll(async () => {
  await sb?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe('testnet G... wallet', () => {
  const signer = Keypair.random();
  const account = () =>
    new TestnetAccount({
      keypair: signer,
      rpcUrl: RPC,
      passphrase: Networks.TESTNET,
      asset: sb.ctx.sbx.asset,
    });

  it('deposits real SBX, adding the trustline when the anchor asks', async () => {
    const acct = account();
    await acct.fund();
    const w = wallet(sb, { signer, pollIntervalMs: 2000 });
    let trustHash: string | undefined;
    const r = await w.deposit({
      amount: '25',
      timeoutMs: 240_000,
      onPendingTrust: async () => {
        trustHash = await acct.addTrustline();
      },
    });
    expect(r.transaction.status).toBe('completed');
    expect(r.statuses).toContain('pending_trust');
    expect(r.transaction.stellar_transaction_id).toMatch(/^[0-9a-f]{64}$/);
    expect(r.transaction.sandbox_simulated).toBe(false);
    record('deposit_g', {
      account: signer.publicKey(),
      transaction: r.transaction.id,
      trustline: trustHash,
      payment: r.transaction.stellar_transaction_id,
    });
  }, 300_000);

  it('withdraws real SBX: the payment with the id memo is detected on chain', async () => {
    await json(sb, 'PUT', '/control/scenario', {
      scenario: 'successful_withdrawal',
      time_scale: 0.1,
    });
    const w = wallet(sb, { signer, pollIntervalMs: 2000 });
    const r = await w.withdraw({ amount: '10', payer: account(), timeoutMs: 240_000 });
    expect(r.transaction.status).toBe('completed');
    expect(r.paymentHashes).toHaveLength(1);
    expect(r.transaction.stellar_transaction_id).toBe(r.paymentHashes[0]);
    record('withdraw_g', {
      account: signer.publicKey(),
      transaction: r.transaction.id,
      payment: r.paymentHashes[0],
      memo: r.transaction.withdraw_memo,
    });
  }, 300_000);
});

describe('testnet C... contract wallet', () => {
  const owner = Keypair.random();
  let acct: TestnetContractAccount;

  it('logs in with SEP-45 against the deployed web auth contract', async () => {
    expect(sb.ctx.webAuthContractId).toMatch(/^C[A-Z2-7]{55}$/);
    const wasm = findWasm('anchor_sandbox_test_account');
    expect(wasm, 'run `stellar contract build` first').toBeDefined();
    acct = new TestnetContractAccount({
      rpcUrl: RPC,
      owner,
      feePayer: Keypair.random(),
      passphrase: Networks.TESTNET,
      sbxContractId: sb.ctx.sbx.contractId,
    });
    const d = await acct.deploy(wasm!);
    record('contract_account', {
      address: d.address,
      deploy: d.hash,
      webAuthContractId: sb.ctx.webAuthContractId,
    });
    const w = wallet(sb, {
      signer: owner,
      contractAccount: d.address,
      latestLedger: () => acct.latestLedger(),
    });
    const r = await w.login();
    expect(r.refused).toEqual([]);
  }, 300_000);

  it('deposits real SBX to the contract account and withdraws to a muxed address', async () => {
    await json(sb, 'PUT', '/control/scenario', { scenario: 'successful_deposit', time_scale: 0.1 });
    const w = wallet(sb, {
      signer: owner,
      contractAccount: acct.address!,
      latestLedger: () => acct.latestLedger(),
      pollIntervalMs: 2000,
    });
    const dep = await w.deposit({ amount: '30', timeoutMs: 240_000 });
    expect(dep.transaction.status).toBe('completed');
    expect(dep.statuses).not.toContain('pending_trust');
    expect(dep.transaction.stellar_transaction_id).toMatch(/^[0-9a-f]{64}$/);
    record('deposit_c', {
      account: acct.address,
      transaction: dep.transaction.id,
      payment: dep.transaction.stellar_transaction_id,
    });

    await json(sb, 'PUT', '/control/scenario', {
      scenario: 'successful_withdrawal',
      time_scale: 0.1,
    });
    const wd = await w.withdraw({ amount: '12', payer: acct, timeoutMs: 240_000 });
    expect(wd.transaction.status).toBe('completed');
    expect(wd.transaction.withdraw_anchor_account).toMatch(/^M/);
    expect(wd.transaction.withdraw_memo).toBeNull();
    expect(wd.transaction.stellar_transaction_id).toBe(wd.paymentHashes[0]);
    record('withdraw_c', {
      account: acct.address,
      transaction: wd.transaction.id,
      payment: wd.paymentHashes[0],
      to: wd.transaction.withdraw_anchor_account,
    });
  }, 600_000);
});
