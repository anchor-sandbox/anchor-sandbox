# anchor-sandbox

A fake Stellar anchor for wallet developers: it settles on testnet in its own SBX asset,
misbehaves on purpose, and grades how your wallet copes. **Sandbox, no real money. Stellar
testnet only, unaudited.**

It implements SEP-1, SEP-10, SEP-45 (contract accounts), SEP-12, SEP-24 and SEP-38, with 25
scenarios such as refunds, holds, expiries, rate limiting, malformed responses, expired tokens
and bad login challenges. A live inspector shows every request, and a wallet report grades 19
rules with evidence and links to the standard, as HTML, JSON or JUnit XML.

Needs Node.js 22.18 or newer.

## Run it

```bash
npx anchor-sandbox start
```

This funds new testnet keys with Friendbot, issues SBX, deploys the SEP-45 web auth contract
and prints the home domain to give your wallet, plus the inspector URL. `--offline` touches no
network and labels every payment as simulated. `anchor-sandbox --help` lists every option;
`anchor-sandbox.toml` and `./.env` can set them too.

## Grade a wallet in CI

```bash
npx anchor-sandbox run --offline --fail-on sep24.single_payment -- npm test
```

It starts a sandbox, runs your tests with `ANCHOR_SANDBOX_URL`, `ANCHOR_SANDBOX_HOME_DOMAIN`
and `ANCHOR_SANDBOX_CONTROL_URL` set, writes `report.json`, `report.html` and
`report.junit.xml` to `anchor-sandbox-report/`, and fails if the tests fail or a chosen rule
fails. Rules your tests never exercised are "not tested", not failures.

## Use it from Vitest

```ts
import { afterAll, beforeAll, it } from 'vitest';
import { assertNoFailedRules, startSandbox, type RunningSandbox } from 'anchor-sandbox';

let sandbox: RunningSandbox;
beforeAll(async () => {
  sandbox = await startSandbox(); // offline, in memory, on a free port
});
afterAll(() => sandbox.close());

it('withdraws exactly as the anchor asks', async () => {
  await sandbox.control.setScenario('successful_withdrawal', 0.1);
  await myWallet.withdraw({ homeDomain: sandbox.homeDomain, amount: '25' }); // your code
  const { report } = await sandbox.control.report();
  assertNoFailedRules(report, ['sep24.withdraw_exact_amount']);
});
```

There is no option for the public network. Documentation, the GitHub Action, the Docker image
and the source are in the project repository. MIT licence.
