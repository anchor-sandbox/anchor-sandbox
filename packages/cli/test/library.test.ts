// The Vitest example from the /docs page and the README, with the bundled test wallet standing
// in for "your code", plus the same check catching a wallet that pays the wrong amount.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { Keypair } from '@stellar/stellar-sdk';
import { OfflinePaymentSender, TestWallet, type Mistake } from '@anchor-sandbox/test-wallet';
import { assertNoFailedRules, startSandbox, type RunningSandbox } from '../src/index.ts';

let sandbox: RunningSandbox;
beforeAll(async () => {
  sandbox = await startSandbox(); // offline, in memory, on a free port
});
afterAll(() => sandbox.close());

async function withdraw(mistakes: Mistake[] = []) {
  const signer = Keypair.random();
  const wallet = new TestWallet({
    homeDomain: sandbox.homeDomain,
    signer,
    pollIntervalMs: 1100,
    mistakes,
  });
  const payer = new OfflinePaymentSender({ baseUrl: sandbox.url, from: signer.publicKey() });
  await wallet.withdraw({ amount: '25', payer, timeoutMs: 20_000 });
}

it('withdraws exactly as the anchor asks', async () => {
  await sandbox.control.setScenario('successful_withdrawal', 0.1);
  await withdraw();
  const { report } = await sandbox.control.report();
  assertNoFailedRules(report, ['sep24.withdraw_exact_amount']);
});

it('fails the chosen rule for a wallet that pays the wrong amount', async () => {
  await sandbox.control.startRun();
  await sandbox.control.setScenario('successful_withdrawal', 0.1);
  await withdraw(['wrong_amount']);
  const { report } = await sandbox.control.report();
  expect(() => assertNoFailedRules(report, ['sep24.withdraw_exact_amount'])).toThrow(
    /sep24.withdraw_exact_amount/,
  );
});
