import { expect, test, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Scripted walkthrough of the REAL running stack (UI -> Express -> PostgreSQL, FastAPI analytics, worker), recorded as video.
 * No voice-over: every step carries an on-screen caption. Synthetic data only; payments / e-signature / email are sandboxes.
 */
const REPO = path.resolve(__dirname, '../../..');
const API = 'http://localhost:4200';
const read = (p: string) => fs.readFileSync(path.join(REPO, p), 'utf8').replace(new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g'), '');
const run = Date.now().toString(36);

// ---------- on-screen captions + visible cursor (re-created after every navigation) ----------
async function installOverlay(page: Page) {
  await page.addInitScript(() => {
    const draw = () => {
      if (!document.body) return;
      let cap = document.getElementById('__cap');
      if (!cap) {
        cap = document.createElement('div'); cap.id = '__cap';
        cap.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:2147483647;padding:12px 24px;background:rgba(15,23,42,.92);color:#fff;font:600 21px Segoe UI,Arial,sans-serif;text-align:center;pointer-events:none;';
        document.body.appendChild(cap);
      }
      const t = sessionStorage.getItem('__cap') || '';
      cap.textContent = t; cap.style.display = t ? 'block' : 'none';
      let dot = document.getElementById('__dot');
      if (!dot) {
        dot = document.createElement('div'); dot.id = '__dot';
        dot.style.cssText = 'position:fixed;z-index:2147483646;width:18px;height:18px;border-radius:50%;background:rgba(239,68,68,.75);border:2px solid #fff;pointer-events:none;transform:translate(-50%,-50%);left:-50px;top:-50px;';
        document.body.appendChild(dot);
      }
    };
    document.addEventListener('DOMContentLoaded', draw);
    window.addEventListener('__cap', draw);
    window.addEventListener('mousemove', (e) => { draw(); const d = document.getElementById('__dot'); if (d) { d.style.left = e.clientX + 'px'; d.style.top = e.clientY + 'px'; } }, true);
    window.addEventListener('mousedown', () => { const d = document.getElementById('__dot'); if (d) d.style.transform = 'translate(-50%,-50%) scale(1.7)'; }, true);
    window.addEventListener('mouseup', () => { const d = document.getElementById('__dot'); if (d) d.style.transform = 'translate(-50%,-50%)'; }, true);
  });
}
const t0 = Date.now();
const say = async (page: Page, text: string, ms = 3200) => {
  console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${text}`);
  await page.evaluate((t) => { sessionStorage.setItem('__cap', t); window.dispatchEvent(new Event('__cap')); }, text).catch(() => {});
  await page.waitForTimeout(Math.round(ms * 1.4)); // slower pacing so captions can be read
};
const hush = (page: Page) => page.evaluate(() => { sessionStorage.removeItem('__cap'); window.dispatchEvent(new Event('__cap')); }).catch(() => {});

// ---------- slides served by the web origin (so sessionStorage / captions behave) ----------
const SLIDE_CSS = `body{margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#0b2a6b;color:#fff;font-family:Segoe UI,Arial,sans-serif}
.box{max-width:1240px;padding:0 40px}h1{font-size:54px;margin:0 0 10px}h2{font-size:38px;margin:0 0 18px}p,li{font-size:25px;line-height:1.45;color:#dbeafe}li{margin:8px 0}b{color:#fff}.ok{color:#86efac}.no{color:#fca5a5}.sm{font-size:20px;color:#93c5fd}table{border-collapse:collapse;font-size:24px}td{padding:6px 18px;border-bottom:1px solid #3b5aa0}`;
async function slide(page: Page, html: string, ms: number) {
  await page.route('**/__slide', (r) => r.fulfill({ contentType: 'text/html', body: `<!doctype html><meta charset=utf-8><style>${SLIDE_CSS}</style><div class=box>${html}</div>` }));
  await page.goto('/__slide');
  await page.waitForTimeout(Math.round(ms * 1.2));
  await page.unroute('**/__slide');
}
const num = (s: string, re: RegExp) => s.match(re)?.[1] ?? '?';

async function login(page: Page, email: string) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('Password123!');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard/);
}
// sign-out lands on / or /login depending on a router race, so wait for the logged-out header instead of a URL
const signOut = async (page: Page) => { await page.getByRole('button', { name: 'Sign out' }).click(); await expect(page.getByRole('link', { name: 'Sign in' })).toBeVisible(); };

test('PropertySphere demo', async ({ page, request }) => {
  await installOverlay(page);
  const propName = `Demo Residences ${run}`;
  const tenantEmail = `demo_${run}@example.test`;

  // ======================================================================================= 1. intro
  const apiTests = num(read('evidence/assessment-12-testing/api-test-summary.txt'), /Tests\s+(\d+) passed/);
  await slide(page, `<h1>PropertySphere</h1><h2>Project 13 — rental lifecycle &amp; facility management</h2>
    <p>A live walkthrough of the real running system: Next.js UI → Express API → PostgreSQL, a FastAPI analytics service and a background worker.</p>
    <p class=sm>Synthetic data only · payments, e-signature and email are <b>sandbox simulations</b> · captions replace voice-over</p>`, 7000);
  await slide(page, `<h2>What you will see</h2><ul><li>Search, filters and location radius</li><li>Inquiry → application → approval → signed lease → activation</li>
    <li>The capstone rule: a unit can never have overlapping active leases</li><li>Rent, deposit and sandbox payments · maintenance workflow</li>
    <li>Analytics (FastAPI) · notifications (worker) · API docs · tests · incident simulations · system health</li></ul>`, 7000);

  // ======================================================================================= 2. architecture
  const svg = (name: string) => fs.readFileSync(path.join(REPO, 'reports/project-explanation/diagrams', name), 'utf8').replace(/width="\d+" height="\d+"/, 'style="width:1160px"');
  await slide(page, `<div style="background:#fff;padding:12px;border-radius:12px;margin:-30px 0">${svg('architecture.svg')}</div>`, 11000);
  await slide(page, `<div style="background:#fff;padding:12px;border-radius:12px;margin:-30px 0">${svg('dataflow.svg')}</div>`, 11000);

  // ======================================================================================= 3. public search
  await page.goto('/');
  await say(page, 'Public search — no login needed. Results come from the real API and PostgreSQL.', 4500);
  await say(page, 'Filter by type, rent, bedrooms and amenities…', 2500);
  await page.getByLabel('Min bedrooms').selectOption('2');
  await page.getByLabel('Amenities').fill('parking');
  await page.getByRole('button', { name: 'Search' }).click();
  await page.waitForTimeout(1500);
  await say(page, '…and search by location: "Near Seattle" within 25 km (haversine approximation, documented).', 3000);
  await page.getByLabel('Near').selectOption('Seattle');
  await page.getByLabel('Sort by').selectOption('distance');
  await page.getByRole('button', { name: 'Search' }).click();
  await page.waitForTimeout(2500);
  await page.getByRole('button', { name: 'Reset' }).click();

  // ======================================================================================= 4. owner creates listing
  await login(page, 'owner@demo.test');
  await say(page, 'Owner portal. The owner creates a property, a unit and a listing — all enforced server-side.', 4500);
  await page.goto('/dashboard/properties');
  await page.getByLabel('Name').fill(propName);
  await page.getByLabel('Address').fill('1 Demo Way');
  await page.getByLabel('City', { exact: true }).fill('Austin');
  await page.getByLabel('Latitude').fill('30.27'); await page.getByLabel('Longitude').fill('-97.74');
  await page.getByRole('button', { name: 'Create property' }).click();
  await expect(page.getByText('Property created')).toBeVisible();
  const card = page.locator('div.rounded-lg', { hasText: propName }).last();
  await card.getByRole('button', { name: 'Units' }).click();
  await card.getByLabel('Unit number').fill('D1');
  await card.getByRole('button', { name: 'Add unit' }).click();
  await expect(card.getByText('Unit D1')).toBeVisible();
  await card.getByRole('button', { name: 'Create listing' }).click();
  await card.getByLabel('Title').fill(`Demo 2BR ${run}`);
  await card.getByLabel('Rent ($/mo)').fill('1800');
  await card.getByLabel('Deposit ($)').fill('1800');
  await card.getByLabel('Available from').fill('2027-01-01');
  await card.getByRole('button', { name: 'Save draft' }).click();
  await page.goto('/dashboard/listings');
  const row = page.getByRole('row', { name: new RegExp(`Demo 2BR ${run}`) });
  await say(page, 'A draft listing is not public. Publishing makes it searchable (and is recorded in listing history).', 3500);
  await row.getByRole('button', { name: 'Publish' }).click();
  await expect(row.getByText('published')).toBeVisible();
  await page.waitForTimeout(1500);

  // assign the facility manager to this property (via the API, as the owner) so the maintenance workflow can be shown later
  const loginApi = async (email: string) => (await (await request.post(`${API}/api/v1/auth/login`, { data: { email, password: 'Password123!' } })).json()).accessToken as string;
  const ownerTok = await loginApi('owner@demo.test'); const adminTok = await loginApi('admin@demo.test');
  const users = await (await request.get(`${API}/api/v1/auth/admin/users`, { headers: { authorization: `Bearer ${adminTok}` } })).json();
  const props = await (await request.get(`${API}/api/v1/properties?pageSize=100`, { headers: { authorization: `Bearer ${ownerTok}` } })).json();
  const pid = props.data.find((p: any) => p.name === propName).id;
  await request.post(`${API}/api/v1/properties/${pid}/facility-managers`, { headers: { authorization: `Bearer ${ownerTok}` }, data: { userId: users.find((u: any) => u.email === 'fm@demo.test').id } });
  await signOut(page);

  // ======================================================================================= 5. tenants apply
  await page.goto('/register');
  await say(page, 'A prospective tenant registers. Validation errors are visible and announced to assistive tech.', 3500);
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.waitForTimeout(2500);
  await page.getByLabel('Full name').fill('Dana Demo');
  await page.getByLabel('Email').fill(tenantEmail);
  await page.getByLabel('Password').fill('Password123!');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/dashboard/);
  await page.goto('/');
  await page.getByLabel('Keyword').fill(`Demo 2BR ${run}`);
  await page.getByRole('button', { name: 'Search' }).click();
  await page.getByRole('link', { name: `Demo 2BR ${run}` }).click();
  await say(page, 'Listing detail: inquiry, visit booking and application — all validated again on the server.', 4000);
  await page.getByLabel('Your name').fill('Dana Demo'); await page.getByLabel('Email').first().fill(tenantEmail);
  await page.getByLabel('Message').fill('Is parking included?');
  await page.getByRole('button', { name: 'Send inquiry' }).click();
  await expect(page.getByText('Inquiry sent')).toBeVisible();
  await page.getByRole('button', { name: 'Submit application' }).click();
  await say(page, 'Submitting an empty application shows field errors — nothing is sent.', 3000);
  await page.getByLabel('Desired move-in').fill('2027-01-01');
  await page.getByLabel('Desired lease end').fill('2027-06-30');
  await page.getByLabel('Monthly income ($)').fill('6000');
  await page.getByRole('button', { name: 'Submit application' }).click();
  await expect(page.getByText('Application submitted')).toBeVisible();
  await say(page, 'A second submit is refused: one open application per applicant per unit (database-enforced).', 3200);
  await page.getByRole('button', { name: 'Submit application' }).click();
  await page.waitForTimeout(2500);
  await say(page, 'Note: an application does NOT reserve the unit and is not a tenancy.', 3500);
  await signOut(page);

  // a competing applicant (overlapping dates)
  await login(page, 'prospect@demo.test');
  await page.goto('/'); await page.getByLabel('Keyword').fill(`Demo 2BR ${run}`);
  await page.getByRole('button', { name: 'Search' }).click();
  await page.getByRole('link', { name: `Demo 2BR ${run}` }).click();
  await say(page, 'A second, competing applicant applies for overlapping dates. Both applications are open.', 3500);
  await page.getByLabel('Desired move-in').fill('2027-03-01');
  await page.getByLabel('Desired lease end').fill('2027-09-30');
  await page.getByLabel('Monthly income ($)').fill('7000');
  await page.getByRole('button', { name: 'Submit application' }).click();
  await expect(page.getByText('Application submitted')).toBeVisible();
  await signOut(page);

  // ======================================================================================= 6. review, lease, capstone
  await login(page, 'owner@demo.test');
  await page.goto('/dashboard/applications');
  await say(page, 'Owner reviews applications. Every transition is a state machine step with actor, time and reason.', 4000);
  const arow = page.getByRole('row', { name: /Dana Demo/ }).filter({ hasText: propName });
  await arow.getByRole('button', { name: 'Start review' }).click();
  await arow.getByRole('button', { name: 'Approve' }).click();
  await expect(arow.getByText('approved')).toBeVisible();
  await say(page, 'Approved — but still not a tenancy. A lease must be prepared, signed and activated.', 3500);
  await page.goto('/dashboard/leases');
  await page.getByRole('button', { name: 'Prepare lease' }).first().click();
  const lrow = page.getByRole('row', { name: new RegExp(propName) });
  await say(page, 'Draft lease prepared from the approved application. Send it to the e-signature SANDBOX (not legally binding).', 4000);
  await lrow.getByRole('button', { name: 'Send for signature' }).click();
  await expect(lrow.getByRole('button', { name: 'Activate' })).toBeDisabled();
  await say(page, 'Activate is disabled: the contract step is incomplete. The API also refuses it (409 contract_incomplete).', 4500);
  await signOut(page);

  await login(page, tenantEmail);
  await page.goto('/dashboard/my-lease');
  await say(page, 'The tenant sees the lease awaiting signature and signs (sandbox). The provider callback is HMAC-verified and de-duplicated.', 4500);
  await page.getByRole('button', { name: 'Sign lease (sandbox)' }).click();
  await expect(page.getByText(/Signed\. Waiting/)).toBeVisible();
  await signOut(page);

  await login(page, 'owner@demo.test');
  await page.goto('/dashboard/leases');
  await say(page, 'CAPSTONE: activation runs in one transaction — row locks, approval + signature checks, overlap check, DB exclusion constraint.', 5500);
  await lrow.getByRole('button', { name: 'Activate' }).click();
  await expect(page.getByText('Lease activated')).toBeVisible();
  await say(page, 'Lease active. Rent schedule and deposit were generated in the same transaction.', 3500);
  await page.goto('/dashboard/applications');
  await say(page, 'The competing overlapping application was closed out automatically: the unit is no longer available for that period.', 5500);
  await signOut(page);

  await login(page, 'prospect@demo.test');
  await page.goto('/dashboard/applications');
  await say(page, 'The competing applicant sees the rejection and the reason…', 3500);
  await page.goto('/dashboard/notifications');
  await say(page, '…and a notification delivered by the background worker (outbox → queue → in-app + sandbox email).', 4500);
  await page.goto('/'); await page.getByLabel('Keyword').fill(`Demo 2BR ${run}`);
  await page.getByRole('button', { name: 'Search' }).click();
  await say(page, 'The leased unit no longer appears in public search.', 3500);
  await signOut(page);

  // ======================================================================================= 7. tenant: rent, deposit, maintenance
  await login(page, tenantEmail);
  await page.goto('/dashboard/my-lease');
  await say(page, 'Tenant portal: deposit and rent schedule. Payments use a SANDBOX provider; no real money.', 4000);
  await page.getByRole('button', { name: 'Pay deposit (sandbox)' }).click();
  await expect(page.getByText('held')).toBeVisible();
  await page.getByRole('button', { name: 'Pay (sandbox)' }).first().click();
  await expect(page.getByRole('row').nth(1).getByText('paid')).toBeVisible();
  await say(page, 'Each payment is idempotent, settled by a signed webhook, and reconciled — amounts can never exceed what is owed.', 5000);
  await page.goto('/dashboard/maintenance');
  await page.getByLabel('Describe the problem').fill(`Kitchen tap is dripping ${run}`);
  await say(page, 'Maintenance: only tenants with an ACTIVE lease can file requests.', 3000);
  await page.getByRole('button', { name: 'Submit request' }).click();
  await expect(page.getByText('Request submitted')).toBeVisible();
  await signOut(page);

  // ======================================================================================= 8. owner assigns, facility manager resolves
  await login(page, 'owner@demo.test');
  await page.goto('/dashboard/maintenance');
  const mrow = page.getByRole('row', { name: new RegExp(`Kitchen tap is dripping ${run}`) });
  await say(page, 'Owner assigns the request to a facility manager of THIS property (others are rejected by the API).', 4000);
  await mrow.getByLabel('Assign to').selectOption({ label: 'Fiona Facility' });
  await mrow.getByRole('button', { name: 'Assign' }).click();
  await expect(page.getByText('Assigned', { exact: true })).toBeVisible();
  await signOut(page);

  await login(page, 'fm@demo.test');
  await page.goto('/dashboard/maintenance');
  await say(page, 'Facility manager: sees only maintenance for assigned properties — never applications, leases or financials.', 4500);
  const frow = page.getByRole('row', { name: new RegExp(`Kitchen tap is dripping ${run}`) });
  await frow.getByRole('button', { name: 'Start work' }).click();
  await frow.getByRole('button', { name: 'Resolve…' }).click();
  await frow.getByLabel('Resolution').fill('Replaced washer');
  await frow.getByLabel('Cost ($)').fill('45.50');
  await frow.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Marked resolved')).toBeVisible();
  await say(page, 'Resolved with notes and cost; the tenant is notified. Cost feeds the analytics.', 3500);
  await signOut(page);

  // ======================================================================================= 9. analytics
  await login(page, 'owner@demo.test');
  await page.goto('/dashboard/analytics');
  await say(page, 'Analytics: Express reads authoritative rows, FastAPI calculates (Decimal maths), the UI shows the result.', 4500);
  await page.getByLabel('Property', { exact: true }).selectOption({ label: propName });
  await page.getByLabel('From').fill('2027-01-01'); await page.getByLabel('To').fill('2027-03-31');
  await page.getByLabel('Property value ($)').fill('300000');
  await page.getByRole('button', { name: 'Calculate' }).click();
  await expect(page.getByText('100.00%')).toBeVisible();
  await say(page, 'Occupancy, arrears aging, maintenance cost, yield — and a valuation that is labelled an ESTIMATE, not an appraisal.', 6000);
  await page.mouse.wheel(0, 600);
  await page.waitForTimeout(3500);

  // ======================================================================================= 10. admin
  await signOut(page);
  await login(page, 'admin@demo.test');
  await page.goto('/dashboard/audit');
  await say(page, 'Admin: the audit log records who did what, with request ids.', 4000);
  await page.goto('/dashboard/jobs');
  await say(page, 'Background jobs: queue counts, failures and a controlled retry path for dead jobs.', 4500);
  await page.goto('/dashboard/users');
  await say(page, 'User management: accounts can be disabled instantly — live sessions end immediately.', 4000);
  await hush(page);
  await signOut(page);

  // ======================================================================================= 11. API docs + health
  await page.goto(`${API}/docs/`);
  await page.waitForTimeout(3000);
  await installOverlay(page);
  await say(page, 'OpenAPI 3.1 + Swagger UI: 65 operations, guarded by a test that fails if the docs drift from the real routes.', 6000);
  await page.goto(`${API}/ready`);
  await say(page, 'API readiness — also verifies that safety constraints still exist in the database.', 3500);
  await page.goto('http://localhost:4301/metrics');
  await say(page, 'Worker metrics: processed / succeeded / retried / dead and queue depth.', 3500);
  await page.goto('http://localhost:8200/openapi.json', { waitUntil: 'domcontentloaded' });
  await say(page, 'The FastAPI analytics service publishes its own typed OpenAPI schema (Pydantic models).', 4500);

  // ======================================================================================= 12. tests, incidents, honest status
  const analytics = num(read('evidence/assessment-05-analytics/pytest-run.txt'), /(\d+) passed/);
  const web = num(read('evidence/assessment-01-frontend/component-tests.txt'), /Tests\s+(\d+) passed/);
  const nm = read('evidence/assessment-13-api-docs/newman-run.txt');
  const nmReq = num(nm, /requests\s+│\s+(\d+)/), nmAs = num(nm, /assertions\s+│\s+(\d+)/);
  await page.goto('/');
  await slide(page, `<h2>Tests — recorded results</h2><table>
    <tr><td>API (Vitest + Supertest, PostgreSQL)</td><td class=ok>${apiTests} passed</td></tr>
    <tr><td>Analytics (pytest)</td><td class=ok>${analytics} passed</td></tr>
    <tr><td>Web components (RTL)</td><td class=ok>${web} passed</td></tr>
    <tr><td>Browser E2E (Playwright)</td><td class=ok>full lifecycle, passing</td></tr>
    <tr><td>Postman journey (Newman)</td><td class=ok>${nmReq} requests · ${nmAs} assertions · 0 failed</td></tr></table>
    <p class=sm>Includes concurrency tests: two simultaneous activations → exactly one winner; duplicate webhooks apply money once.</p>`, 9000);
  const before = read('evidence/assessment-15-incidents/before-fix.txt'), after = read('evidence/assessment-15-incidents/after-fix.txt');
  await slide(page, `<h2>Incident simulations</h2><p>Five incidents: incorrect availability · duplicate application · rent payment mismatch · document exposure · failed lease workflow.</p>
    <p>Scenarios were run against the code <b>before</b> the fixes: <span class=no>${num(before, /Tests\s+(\d+) failed/)} of ${num(before, /passed \((\d+)\)/)} failed</span> (the reproduction). After the fixes: <span class=ok>${num(after, /Tests\s+(\d+) passed/)} passed</span>.</p>
    <p class=sm>Each has a root-cause report, regression tests and a recovery runbook.</p>`, 9000);
  await slide(page, `<h2>Delivery &amp; honest status</h2><ul>
    <li><span class=ok>Verified:</span> UI, API, analytics, workers, database constraints, API docs, incident fixes</li>
    <li><span class=no>Not shown / not done:</span> Docker stack and CI/CD pipelines were written and validated statically but <b>not run</b>; nothing is <b>deployed</b></li>
    <li>Integrations are <b>sandbox simulations</b>; documents use local disk; no map-tile provider</li></ul>
    <h1 style="margin-top:30px">Thank you</h1>`, 10000);
});
