// A wallet test suite as `anchor-sandbox run` would launch it: it reads the sandbox from the
// environment, does one deposit, and makes the mistakes listed in WALLET_MISTAKES.
import { Keypair } from '@stellar/stellar-sdk';
import { TestWallet, type Mistake } from '@anchor-sandbox/test-wallet';

const mistakes = (process.env.WALLET_MISTAKES ?? '').split(',').filter(Boolean) as Mistake[];
const wallet = new TestWallet({
  homeDomain: process.env.ANCHOR_SANDBOX_HOME_DOMAIN!,
  signer: Keypair.random(),
  pollIntervalMs: 1100,
  mistakes,
});
const r = await wallet.deposit({ amount: '10', timeoutMs: 30_000 });
console.log(`deposit ${r.transaction.id} ${r.transaction.status}`);
process.exit(Number(process.env.WALLET_EXIT ?? 0));
