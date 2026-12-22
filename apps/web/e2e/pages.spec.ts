import { expect, test } from '@playwright/test';
import { Keypair } from '@stellar/stellar-sdk';
import { TestWallet } from '@anchor-sandbox/test-wallet';

const port = Number(process.env.E2E_PORT ?? 4310);
const LOCAL = `localhost:${port}`;
const HOSTED = `http://localhost:${port + 1}`;
const NOTICE = 'Sandbox, no real money. Stellar testnet, unaudited.';

async function control(path: string, init: { method?: string; body?: unknown } = {}) {
  const res = await fetch(`http://${LOCAL}${path}`, {
    method: init.method ?? 'GET',
    ...(init.body !== undefined
      ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(init.body) }
      : {}),
  });
  return res.json();
}

test.beforeEach(async () => {
  await control('/control/scenario', {
    method: 'PUT',
    body: { scenario: 'successful_withdrawal', time_scale: 0.05 },
  });
});

test('every page shows the testnet notice', async ({ page }) => {
  for (const path of [
    '/',
    '/inspector',
    '/scenarios',
    '/docs',
    '/report/AAAAAAAAAAAAAAAA',
    '/interactive/deposit',
  ]) {
    await page.goto(path);
    await expect(page.getByTestId('notice')).toHaveText(NOTICE);
  }
});

test('home page shows live values from this sandbox', async ({ page }) => {
  const info = await control('/control/info');
  await page.goto('/');
  await expect(page.getByTestId('mode')).toContainText('Offline: payments are simulated');
  await expect(page.getByText(info.asset.id)).toBeVisible();
  await expect(
    page.getByRole('link', { name: `http://${LOCAL}/.well-known/stellar.toml` }),
  ).toBeVisible();
});

test('scenario catalogue lists every scenario and selects one', async ({ page }) => {
  const { scenarios } = await control('/control/scenarios');
  expect(scenarios.length).toBeGreaterThanOrEqual(20);
  await page.goto('/scenarios');
  await expect(page.locator('[data-testid^="scenario-"]')).toHaveCount(scenarios.length);
  await page
    .getByTestId('scenario-stuck_pending')
    .locator('xpath=ancestor::section')
    .getByRole('button', { name: 'Use this scenario' })
    .click();
  await expect(page.getByRole('status')).toContainText('stuck_pending');
  expect((await control('/control/session')).scenario).toBe('stuck_pending');
});

test('withdrawal through the hosted popup, followed and finished in the inspector, then graded', async ({
  page,
  context,
}) => {
  await control('/control/runs', { method: 'POST', body: {} });
  const wallet = new TestWallet({
    homeDomain: LOCAL,
    signer: Keypair.random(),
    pollIntervalMs: 1100,
  });
  const started = await wallet.start('withdraw', { amount: '12' });

  // The wallet opens the interactive URL in a popup and listens for postMessage.
  await page.goto('/docs');
  await page.evaluate(() => {
    (window as unknown as { received: unknown[] }).received = [];
    window.addEventListener('message', (e) =>
      (window as unknown as { received: unknown[] }).received.push(e.data),
    );
  });
  const popupPromise = context.waitForEvent('page');
  await page.evaluate(
    (url) => window.open(`${url}&callback=postMessage`, 'anchor', 'width=480,height=720'),
    started.url,
  );
  const popup = await popupPromise;
  await expect(popup.getByRole('heading', { name: 'Sandbox, no real money' })).toBeVisible();
  await expect(popup.getByLabel('Amount (SBX)')).toHaveValue('12');
  await popup.getByLabel('First or given name').fill('Ada');
  await popup.getByLabel('Last or family name').fill('Sandbox');
  await popup.getByLabel('Email address').fill('ada@example.com');
  await popup.getByLabel('Name of the (fake) bank').fill('Sandbox Bank');
  await popup.getByLabel('Number identifying the (fake) bank account').fill('000123');
  await popup.getByRole('button', { name: 'Continue' }).click();
  await expect(popup.getByTestId('interactive-done')).toContainText('pending_user_transfer_start');
  await expect(popup.getByTestId('interactive-done')).toContainText('memo');

  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (
            window as unknown as {
              received: Array<{ transaction?: { id: string; status: string } }>;
            }
          ).received,
      ),
    )
    .toEqual([
      expect.objectContaining({
        transaction: expect.objectContaining({
          id: started.id,
          status: 'pending_user_transfer_start',
        }),
      }),
    ]);

  // The inspector shows the transaction and simulates the wallet's payment.
  await page.goto('/inspector');
  await expect(page.getByTestId('live')).toHaveText('live');
  const card = page.getByTestId('transaction').first();
  await expect(card).toHaveAttribute('data-status', 'pending_user_transfer_start');
  await card.getByRole('button', { name: /withdrawal/ }).click();
  await card.getByRole('button', { name: /Simulate the wallet's payment/ }).click();
  await expect(card).toHaveAttribute('data-status', 'completed', { timeout: 30_000 });
  await expect(card).toContainText('(simulated)');
  const tx = await wallet.getTransaction(started.id);
  expect(tx.status).toBe('completed');

  // more_info_url opens a status page that needs no login.
  const statusPage = await context.newPage();
  await statusPage.goto(tx.more_info_url!);
  await expect(statusPage.getByTestId('status-view')).toContainText('completed');
  await statusPage.close();

  // Requests from the wallet appear in the live log.
  await page.getByRole('button', { name: 'HTTP', exact: true }).click();
  // Newest first: the first matching entry is this test's request.
  const started_ = page
    .getByTestId('http-event')
    .filter({ hasText: '/sep24/transactions/withdraw/interactive' })
    .first();
  await expect(started_).toBeVisible();
  await started_.getByRole('button').click();
  await expect(page.getByText(`"id": "${started.id}"`).first()).toBeVisible();

  // Report.
  await page.getByRole('button', { name: 'Create wallet report' }).click();
  await expect(page.getByTestId('report-created')).toBeVisible();
  await page.getByRole('link', { name: 'Open the report' }).click();
  await expect(page.getByRole('heading', { name: 'Wallet report' })).toBeVisible();
  await expect(page.getByTestId('simulated')).toBeVisible();
  await expect(page.locator('[data-rule="sep1.discovery"]')).toHaveAttribute('data-status', 'pass');
  await expect(page.locator('[data-rule="sep24.withdraw_exact_amount"]')).toHaveAttribute(
    'data-status',
    'pass',
  );
  const xml = await page.request.get(page.url().replace('/report/', '/api/reports/') + '.xml');
  expect(await xml.text()).toContain('<testsuites');
});

test('an inspector user moves a transaction by hand along allowed statuses only', async ({
  page,
}) => {
  await control('/control/scenario', {
    method: 'PUT',
    body: { scenario: 'stuck_pending', time_scale: 1 },
  });
  const wallet = new TestWallet({
    homeDomain: LOCAL,
    signer: Keypair.random(),
    pollIntervalMs: 1100,
  });
  const started = await wallet.start('deposit', { amount: '30' });
  await wallet.completeInteractive(started.url, { amount: '30' });
  await page.goto('/inspector');
  const card = page.getByTestId('transaction').filter({ hasText: started.id.slice(-6) });
  await card.getByRole('button', { name: /deposit/ }).click();
  await expect(card.getByRole('button', { name: '→ completed' })).toHaveCount(0);
  const allowed = (await control(`/control/transactions/${started.id}`)).sandbox
    .allowed_next_statuses as string[];
  expect(allowed).toContain('error');
  await card.getByLabel('Message for the status change').fill('Bank is closed for the holiday');
  await card.getByRole('button', { name: '→ error' }).click();
  await expect(card).toHaveAttribute('data-status', 'error');
  const tx = await wallet.getTransaction(started.id);
  expect(tx).toMatchObject({ status: 'error', message: 'Bank is closed for the holiday' });
});

test('a bad report link and a bad interactive link explain themselves', async ({ page }) => {
  // Next.js adds an empty route-announcer alert; ours are the ones with text.
  const alert = () => page.getByRole('alert').filter({ hasText: /./ });
  await page.goto('/report/not-a-report');
  await expect(alert()).toHaveText('This is not a report link.');
  await page.goto('/report/AAAAAAAAAAAAAAAA');
  await expect(alert()).toContainText('report not found');
  await page.goto('/interactive/withdraw?transaction_id=nope&token=nope');
  await expect(alert()).toContainText('not valid');
});

test('hosted demo: private sessions, fake prefilled customer data', async ({ browser }) => {
  const a = await browser.newContext({ baseURL: HOSTED });
  const b = await browser.newContext({ baseURL: HOSTED });
  const pa = await a.newPage();
  const pb = await b.newPage();
  for (const p of [pa, pb]) {
    await p.goto('/inspector');
    await p.getByRole('button', { name: 'Start my session' }).click();
    await expect(p.getByTestId('live')).toHaveText('live');
  }
  const ids = await Promise.all(
    [pa, pb].map((p) =>
      p.evaluate(
        () => JSON.parse(localStorage.getItem('anchor-sandbox-session') ?? '{}').id as string,
      ),
    ),
  );
  expect(ids[0]).toBeTruthy();
  expect(ids[0]).not.toBe(ids[1]);

  // Visitor A changes the scenario; visitor B's session is unaffected.
  await pa.getByTestId('scenario-select').selectOption('stuck_pending');
  await expect(pa.getByTestId('scenario-select')).toHaveValue('stuck_pending');
  await pb.reload();
  await expect(pb.getByTestId('scenario-select')).toHaveValue('successful_deposit');

  // Control calls without the session token are refused.
  const denied = await fetch(`${HOSTED}/control/session`);
  expect(denied.status).toBe(401);

  // A wallet transfer on the hosted demo shows fake, prefilled customer details with a warning.
  // The hosted sandbox advertises https:// URLs (it must); the test listener is plain HTTP.
  const plain: typeof fetch = (url, init) =>
    fetch(String(url).replace(`https://localhost:${port + 1}`, HOSTED), init);
  const wallet = new TestWallet({
    homeDomain: `localhost:${port + 1}`,
    signer: Keypair.random(),
    pollIntervalMs: 1100,
    fetch: plain,
  });
  const started = await wallet.start('deposit', { amount: '5' });
  const u = new URL(started.url);
  await pa.goto(`/interactive/deposit${u.search}`);
  await expect(pa.getByTestId('fake-data-warning')).toBeVisible();
  await expect(pa.getByLabel('First or given name')).toHaveValue('Ada');
  await a.close();
  await b.close();
});

test('every page fits a phone screen without sideways scrolling', async ({ browser }) => {
  const phone = await browser.newContext({
    viewport: { width: 360, height: 740 },
    isMobile: true,
    hasTouch: true,
  });
  const page = await phone.newPage();
  for (const path of [
    '/',
    '/inspector',
    '/scenarios',
    '/docs',
    '/report/AAAAAAAAAAAAAAAA',
    '/interactive/deposit',
    '/interactive/status',
  ]) {
    await page.goto(path);
    await expect(page.getByTestId('notice')).toBeVisible();
    await page.waitForLoadState('networkidle');
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow, `${path} scrolls sideways by ${overflow}px`).toBeLessThanOrEqual(0);
  }
  await phone.close();
});

test('keyboard: the navigation and the docs contents work without a mouse', async ({ page }) => {
  await page.goto('/');
  let reached = false;
  for (let i = 0; i < 15 && !reached; i++) {
    await page.keyboard.press('Tab');
    reached = await page.evaluate(() => document.activeElement?.textContent?.trim() === 'Docs');
  }
  expect(reached).toBe(true);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/docs$/);

  const contents = page.getByRole('navigation', { name: 'On this page' });
  await contents.getByRole('link', { name: 'CI guide' }).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#ci$/);
  await expect(page.locator('#ci')).toContainText('anchor-sandbox run');
  await expect(page.locator('#coverage')).toContainText('71 checks');
  await expect(page.locator('#magic')).toContainText('10.04');
});
