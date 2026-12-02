import http from 'node:http';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { API, api, auth, makeUser, readyLease, resetDb, seedListing } from './helpers.js';
import { pool } from '../src/db/pool.js';

beforeEach(resetDb);

// ---------- failure-path tests against a controllable stub ----------
describe('analytics client resilience (stub upstream)', () => {
  let server: http.Server; let calls = 0; let mode: 'ok' | 'flaky' | 'down' | 'bad' = 'ok';
  beforeAll(async () => {
    server = http.createServer((req, res) => {
      calls++;
      req.resume();
      if (mode === 'down' || (mode === 'flaky' && calls < 3)) { res.statusCode = 500; return void res.end('{}'); }
      if (mode === 'bad') { res.statusCode = 422; return void res.end('{}'); }
      res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ stub: true, cells: [] }));
    });
    await new Promise<void>((r) => server.listen(0, r));
    process.env.ANALYTICS_URL = `http://127.0.0.1:${(server.address() as any).port}`;
    process.env.ANALYTICS_RETRIES = '2'; process.env.ANALYTICS_TIMEOUT_MS = '1000';
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  async function withListing() { const o = await makeUser('owner'); await seedListing(o); }

  it('retries transient 5xx and then succeeds', async () => {
    await withListing(); calls = 0; mode = 'flaky';
    const r = await api().get(`${API}/geo/area-stats`);
    expect(r.status).toBe(200); expect(calls).toBe(3);
  });
  it('returns a safe 503 (no internals) after retries are exhausted', async () => {
    await withListing(); calls = 0; mode = 'down';
    const r = await api().get(`${API}/geo/area-stats`);
    expect(r.status).toBe(503); expect(r.body.error.code).toBe('analytics_unavailable');
    expect(JSON.stringify(r.body)).not.toMatch(/ECONN|upstream|stack/i); expect(calls).toBe(3);
  });
  it('does not retry client errors (4xx)', async () => {
    await withListing(); calls = 0; mode = 'bad';
    const r = await api().get(`${API}/geo/area-stats`);
    expect(r.status).toBe(502); expect(calls).toBe(1);
  });
  it('times out a hung upstream and reports unavailable', async () => {
    const hang = http.createServer(() => { /* never respond */ });
    await new Promise<void>((r) => hang.listen(0, r));
    const prev = [process.env.ANALYTICS_URL, process.env.ANALYTICS_TIMEOUT_MS, process.env.ANALYTICS_RETRIES];
    process.env.ANALYTICS_URL = `http://127.0.0.1:${(hang.address() as any).port}`; process.env.ANALYTICS_TIMEOUT_MS = '300'; process.env.ANALYTICS_RETRIES = '0';
    await withListing();
    const t = Date.now(); const r = await api().get(`${API}/geo/area-stats`);
    expect(r.status).toBe(503); expect(Date.now() - t).toBeLessThan(2000);
    [process.env.ANALYTICS_URL, process.env.ANALYTICS_TIMEOUT_MS, process.env.ANALYTICS_RETRIES] = prev as string[];
    hang.closeAllConnections(); await new Promise<void>((r) => hang.close(() => r()));
  });
  it('authorization: summary only for the property owner/assigned broker/admin; never facility or other tenants/owners', async () => {
    mode = 'ok';
    const o = await makeUser('owner'), o2 = await makeUser('owner'), t = await makeUser('tenant'), fm = await makeUser('facility_manager');
    const s = await seedListing(o);
    await api().post(`${API}/properties/${s.propertyId}/facility-managers`).set(auth(o)).send({ userId: fm.id });
    expect((await api().get(`${API}/analytics/properties/${s.propertyId}/summary`)).status).toBe(401);
    for (const u of [o2, t, fm]) expect((await api().get(`${API}/analytics/properties/${s.propertyId}/summary`).set(auth(u))).status).toBe(404);
    expect((await api().get(`${API}/analytics/properties/${s.propertyId}/summary?from=2027-02-01&to=2027-01-01`).set(auth(o))).status).toBe(400);
    expect((await api().get(`${API}/analytics/properties/${s.propertyId}/summary?capRatePct=0`).set(auth(o))).status).toBe(400);
  });
});

// ---------- real integration against the actual FastAPI service ----------
const py = path.resolve(__dirname, '../../property-analytics/.venv/Scripts/python.exe');
const pyUnix = path.resolve(__dirname, '../../property-analytics/.venv/bin/python');
const python = fs.existsSync(py) ? py : fs.existsSync(pyUnix) ? pyUnix : process.env.PYTHON;
describe.skipIf(!python)('analytics integration (real FastAPI process)', () => {
  let proc: ChildProcess; const PORT = 8123;
  beforeAll(async () => {
    proc = spawn(python!, ['-m', 'uvicorn', 'app.main:app', '--port', String(PORT), '--log-level', 'warning'], { cwd: path.resolve(__dirname, '../../property-analytics'), stdio: 'ignore' });
    for (let i = 0; i < 50; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/ready`)).ok) break; } catch { /* waiting */ } await new Promise((r) => setTimeout(r, 200)); }
    process.env.ANALYTICS_URL = `http://127.0.0.1:${PORT}`; process.env.ANALYTICS_RETRIES = '1'; process.env.ANALYTICS_TIMEOUT_MS = '5000';
  }, 30_000);
  afterAll(() => { proc?.kill(); });

  it('computes occupancy, arrears, maintenance, yield and valuation from real DB rows', async () => {
    const o = await makeUser('owner'), t = await makeUser('tenant'), fm = await makeUser('facility_manager');
    const s = await seedListing(o, { rent: 1500, deposit: 0 });
    await api().post(`${API}/units/${s.unitId}/listings`).set(auth(o)).send({ title: 'x', monthlyRent: 1, availableFrom: '2027-01-01' }); // noise
    const { leaseId } = await readyLease(o, t, s.unitId, '2027-01-01', '2027-06-30');
    await api().post(`${API}/leases/${leaseId}/activate`).set(auth(o));
    await api().post(`${API}/properties/${s.propertyId}/facility-managers`).set(auth(o)).send({ userId: fm.id });
    const m = (await api().post(`${API}/maintenance`).set(auth(t)).send({ category: 'plumbing', description: 'leak' })).body;
    await api().post(`${API}/maintenance/${m.id}/assign`).set(auth(o)).send({ assigneeId: fm.id });
    await api().post(`${API}/maintenance/${m.id}/status`).set(auth(fm)).send({ to: 'in_progress' });
    await api().post(`${API}/maintenance/${m.id}/status`).set(auth(fm)).send({ to: 'resolved', resolution: 'fixed', cost: 120.5 });
    await pool.query("UPDATE maintenance_requests SET created_at='2027-02-10'");

    const r = await api().get(`${API}/analytics/properties/${s.propertyId}/summary?from=2027-01-01&to=2027-03-31&propertyValue=300000&annualOperatingCosts=3600`).set(auth(o));
    expect(r.status).toBe(200);
    expect(r.body.occupancy.occupancy_rate_pct).toBe('100.00');          // leased all 90 days
    expect(r.body.arrears.total_arrears).toBe('4500.00');                // Jan,Feb,Mar installments all unpaid
    expect(r.body.arrears.overdue_installments).toBe(3);
    expect(r.body.maintenance.total_cost).toBe('120.50');
    expect(r.body.rentalYield.gross_yield_pct).toBe('5.70');             // 18000 x (1-5% vacancy) / 300000
    expect(r.body.rentalYield.net_yield_pct).toBe('4.50');
    expect(r.body.valuation.disclaimer).toMatch(/ESTIMATE ONLY/);
    expect(typeof r.body.occupancy.per_unit[s.unitId]).toBe('string');
  });
  it('area stats go through the real service', async () => {
    const o = await makeUser('owner'); await seedListing(o, { rent: 1000 }); await seedListing(o, { rent: 2000 });
    const r = await api().get(`${API}/geo/area-stats?cellDegrees=1`);
    expect(r.status).toBe(200); expect(r.body.cells[0].count).toBe(2); expect(r.body.cells[0].avg_rent).toBe('1500.00');
  });
  it('property with no units gives a clear 409', async () => {
    const o = await makeUser('owner');
    const p = (await api().post(`${API}/properties`).set(auth(o)).send({ name: 'Empty', propertyType: 'house', addressLine: 'a', city: 'b' })).body;
    expect((await api().get(`${API}/analytics/properties/${p.id}/summary`).set(auth(o))).status).toBe(409);
  });
});
