import { expect, test, type Page } from '@playwright/test';
import fs from 'node:fs';

// Full browser journey against the real stack (Next -> Express -> PostgreSQL). Uses synthetic data only.
// Prereq: API on :4000 with a migrated + seeded dev DB (`npm run db:migrate && npm run db:seed`), web built (`npm run build`).
const SHOTS = process.env.SHOTS_DIR;
const PW = process.env.DEMO_PASSWORD || 'Password123!';
const shot = async (p: Page, name: string) => { if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await p.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); } };

async function login(page: Page, email: string, password = PW) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard/);
}
const signOut = (page: Page) => page.getByRole('button', { name: 'Sign out' }).click();

test('public search, validation and route protection', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Find your next home' })).toBeVisible();
  await expect(page.getByText(/listings? found/)).toBeVisible();
  await shot(page, 'property-search');
  await page.getByLabel('Near').selectOption('Seattle');
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(page.getByText('Harbor House').first()).toBeVisible();
  await expect(page.getByText('Maple Court')).toHaveCount(0); // radius filter excludes Austin
  await page.goto('/dashboard/leases'); // unauthenticated -> redirected
  await expect(page).toHaveURL(/\/login/);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByLabel('Email').fill('x@y.test'); await page.getByLabel('Password').fill('wrong-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('p[role=alert]')).toContainText('Invalid email or password');
});

test('full rental lifecycle through the UI, incl. capstone guard', async ({ page, browser }) => {
  const run = Date.now().toString(36);
  const propName = `E2E Tower ${run}`;
  const tenantEmail = `tenant_${run}@e2e.test`;

  // --- owner creates property, unit and a published listing
  await login(page, 'owner@demo.test');
  await shot(page, 'owner-dashboard');
  await page.goto('/dashboard/properties');
  await page.getByLabel('Name').fill(propName);
  await page.getByLabel('Address').fill('1 Test Way');
  await page.getByLabel('City', { exact: true }).fill('Austin');
  await page.getByRole('button', { name: 'Create property' }).click();
  await expect(page.getByText('Property created')).toBeVisible();
  const card = page.locator('div.rounded-lg', { hasText: propName }).last();
  await card.getByRole('button', { name: 'Units' }).click();
  await card.getByLabel('Unit number').fill('E1');
  await card.getByRole('button', { name: 'Add unit' }).click();
  await expect(card.getByText('Unit E1')).toBeVisible();
  await card.getByRole('button', { name: 'Create listing' }).click();
  await card.getByLabel('Title').fill(`Listing ${run}`);
  await card.getByLabel('Rent ($/mo)').fill('1800');
  await card.getByLabel('Deposit ($)').fill('1800');
  await card.getByLabel('Available from').fill('2027-01-01');
  await card.getByRole('button', { name: 'Save draft' }).click();
  await page.goto('/dashboard/listings');
  const row = page.getByRole('row', { name: new RegExp(`Listing ${run}`) });
  await row.getByRole('button', { name: 'Publish' }).click();
  await expect(row.getByText('published')).toBeVisible();
  await signOut(page);

  // --- new tenant registers, finds the listing, applies
  await page.goto('/register');
  await page.getByLabel('Full name').fill('Erin E2E');
  await page.getByLabel('Email').fill(tenantEmail);
  await page.getByLabel('Password').fill(PW);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/dashboard/);
  await page.goto('/');
  await page.getByLabel('Keyword').fill(`Listing ${run}`);
  await page.getByRole('button', { name: 'Search' }).click();
  await page.getByRole('link', { name: `Listing ${run}` }).click();
  await expect(page.getByRole('heading', { name: `Listing ${run}` })).toBeVisible();
  await shot(page, 'listing-detail');
  await page.getByRole('button', { name: 'Submit application' }).click(); // empty -> visible errors
  await expect(page.getByText('Required').first()).toBeVisible();
  await page.getByLabel('Desired move-in').fill('2027-01-01');
  await page.getByLabel('Desired lease end').fill('2027-06-30');
  await page.getByLabel('Monthly income ($)').fill('6000');
  await page.getByRole('button', { name: 'Submit application' }).click();
  await expect(page.getByText('Application submitted')).toBeVisible();
  await page.getByRole('button', { name: 'Submit application' }).click(); // duplicate -> safe server error
  await expect(page.getByText('already have an open application')).toBeVisible();
  const tenantStorage = await page.context().storageState();

  // --- owner approves; lease prep; send for signature
  await signOut(page);
  await login(page, 'owner@demo.test');
  await page.goto('/dashboard/applications');
  const arow = page.getByRole('row', { name: /Erin E2E/ }).filter({ hasText: propName });
  await arow.getByRole('button', { name: 'Start review' }).click();
  await arow.getByRole('button', { name: 'Approve' }).click();
  await expect(arow.getByText('approved')).toBeVisible();
  await shot(page, 'application-approved');
  await page.goto('/dashboard/leases');
  await page.getByRole('button', { name: 'Prepare lease' }).first().click();
  const lrow = page.getByRole('row', { name: new RegExp(propName) });
  await lrow.getByRole('button', { name: 'Send for signature' }).click();
  await expect(lrow.getByRole('button', { name: 'Activate' })).toBeDisabled(); // contract step incomplete
  const ownerStorage = await page.context().storageState();

  // --- tenant signs (sandbox)
  const tctx = await browser.newContext({ storageState: tenantStorage });
  const tp = await tctx.newPage();
  await tp.goto('/dashboard/my-lease');
  await tp.getByRole('button', { name: 'Sign lease (sandbox)' }).click();
  await expect(tp.getByText(/Signed\. Waiting/)).toBeVisible();

  // --- owner activates
  await page.goto('/dashboard/leases');
  await lrow.getByRole('button', { name: 'Activate' }).click();
  await expect(page.getByText('Lease activated')).toBeVisible();
  await expect(lrow.getByText('active', { exact: true })).toBeVisible();
  await shot(page, 'lease-activated');

  // --- tenant pays first rent and deposit (sandbox) and files a maintenance request
  await tp.reload();
  await expect(tp.getByText('Rent schedule')).toBeVisible();
  await tp.getByRole('button', { name: 'Pay deposit (sandbox)' }).click();
  await expect(tp.getByText('held')).toBeVisible();
  await tp.getByRole('button', { name: 'Pay (sandbox)' }).first().click();
  await expect(tp.getByRole('row').nth(1).getByText('paid')).toBeVisible();
  await shot(tp, 'rent-schedule');
  await tp.goto('/dashboard/maintenance');
  await tp.getByLabel('Describe the problem').fill(`Kitchen tap is dripping ${run}`);
  await tp.getByRole('button', { name: 'Submit request' }).click();
  await expect(tp.getByText('Request submitted')).toBeVisible();
  await shot(tp, 'maintenance-request');

  // --- worker delivered notifications (outbox -> worker -> in-app)
  await tp.goto('/dashboard/notifications');
  // the worker delivers asynchronously and the page does not live-refresh: reload until the last notification arrives
  await expect(async () => {
    await tp.reload();
    await expect(tp.getByText('Your lease is now active')).toBeVisible({ timeout: 3000 });
    await expect(tp.getByText('Payment received').first()).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 45_000 });
  await expect(tp.getByText('Application update: approved')).toBeVisible();
  await expect(tp.getByText('Your lease is now active')).toBeVisible();
  await expect(tp.getByText('Payment received').first()).toBeVisible();
  await shot(tp, 'notifications');

  // --- owner sees the request; cross-user URL access is blocked server-side
  await page.goto('/dashboard/maintenance');
  await expect(page.getByText(`Kitchen tap is dripping ${run}`)).toBeVisible();
  const leaseId = await tp.evaluate(async () => {
    const s = JSON.parse(localStorage.getItem('ps.session')!);
    return (await (await fetch('/api/v1/leases', { headers: { authorization: `Bearer ${s.accessToken}` } })).json())[0].id as string;
  });
  const other = await browser.newContext();
  const op = await other.newPage();
  await op.goto('/login');
  await op.getByLabel('Email').fill('prospect@demo.test'); await op.getByLabel('Password').fill(PW);
  await op.getByRole('button', { name: 'Sign in' }).click();
  await expect(op).toHaveURL(/dashboard/);
  const status = await op.evaluate(async (id) => {
    const s = JSON.parse(localStorage.getItem('ps.session')!);
    return (await fetch(`/api/v1/leases/${id}`, { headers: { authorization: `Bearer ${s.accessToken}` } })).status;
  }, leaseId);
  expect(status).toBe(404);

  // --- owner analytics page: real data via Express -> FastAPI
  await page.goto('/dashboard/analytics');
  await page.getByLabel('Property', { exact: true }).selectOption({ label: propName });
  await page.getByLabel('From').fill('2027-01-01'); await page.getByLabel('To').fill('2027-03-31');
  await page.getByLabel('Property value ($)').fill('300000');
  await page.getByRole('button', { name: 'Calculate' }).click();
  await expect(page.getByText('100.00%')).toBeVisible();      // unit leased for the whole period
  await expect(page.getByText('$3,600.00').first()).toBeVisible(); // Feb + Mar unpaid (Jan was paid in the UI)
  await shot(page, 'property-analytics');
  void ownerStorage;
  await tctx.close(); await other.close();
});
