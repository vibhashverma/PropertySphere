import crypto from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { API, api, auth, makeUser, readyLease, resetDb, seedListing, sign } from './helpers.js';
import { pool } from '../src/db/pool.js';

beforeEach(resetDb);
const post = (path: string, body: object, headers: Record<string, string> = {}) =>
  api().post(`${API}${path}`).set('content-type', 'application/json').set(headers).send(JSON.stringify(body));

describe('authentication', () => {
  it('rejects missing/invalid tokens and bad credentials', async () => {
    expect((await api().get(`${API}/properties`)).status).toBe(401);
    expect((await api().get(`${API}/properties`).set('Authorization', 'Bearer nope')).status).toBe(401);
    const bad = await api().post(`${API}/auth/login`).send({ email: 'x@y.com', password: 'whatever' });
    expect(bad.status).toBe(401);
    expect(JSON.stringify(bad.body)).not.toMatch(/stack|select /i);
  });
  it('validates input with safe errors', async () => {
    const r = await api().post(`${API}/auth/register`).send({ email: 'bad', password: 'short' });
    expect(r.status).toBe(400); expect(r.body.error.code).toBe('validation_error');
    expect(r.headers['x-request-id']).toBeTruthy();
  });
  it('refresh rotates tokens, logout revokes, reuse revokes all sessions', async () => {
    const reg = await api().post(`${API}/auth/register`).send({ email: 'rot@test.example', password: 'Password123!', fullName: 'R' });
    const r1 = reg.body.refreshToken;
    const rot = await api().post(`${API}/auth/refresh`).send({ refreshToken: r1 });
    expect(rot.status).toBe(200);
    const reuse = await api().post(`${API}/auth/refresh`).send({ refreshToken: r1 });
    expect(reuse.status).toBe(401); expect(reuse.body.error.code).toBe('token_reuse');
    expect((await api().post(`${API}/auth/refresh`).send({ refreshToken: rot.body.refreshToken })).status).toBe(401);
  });
  it('public registration cannot create admin/facility accounts', async () => {
    const r = await api().post(`${API}/auth/register`).send({ email: 'a@test.example', password: 'Password123!', fullName: 'A', role: 'admin' });
    expect(r.status).toBe(400);
  });
});

describe('resource-level authorization', () => {
  it("owner cannot see or modify another owner's property", async () => {
    const o1 = await makeUser('owner'), o2 = await makeUser('owner');
    const s = await seedListing(o1);
    expect((await api().get(`${API}/properties/${s.propertyId}`).set(auth(o2))).status).toBe(404);
    expect((await api().post(`${API}/properties/${s.propertyId}/units`).set(auth(o2)).send({ unitNumber: 'X', bedrooms: 1, bathrooms: 1 })).status).toBe(404);
    expect((await api().post(`${API}/units/${s.unitId}/listings`).set(auth(o2)).send({ title: 't', monthlyRent: 1, availableFrom: '2027-01-01' })).status).toBe(404);
    expect((await api().get(`${API}/properties`).set(auth(o2))).body.total).toBe(0);
  });
  it('broker only acts on assigned properties', async () => {
    const o = await makeUser('owner'), b = await makeUser('broker');
    const s = await seedListing(o);
    expect((await api().get(`${API}/properties/${s.propertyId}`).set(auth(b))).status).toBe(404);
    expect((await api().post(`${API}/properties/${s.propertyId}/brokers`).set(auth(b)).send({ userId: b.id })).status).toBe(404); // cannot self-assign
    expect((await api().post(`${API}/properties/${s.propertyId}/brokers`).set(auth(o)).send({ userId: b.id })).status).toBe(204);
    expect((await api().get(`${API}/properties/${s.propertyId}`).set(auth(b))).status).toBe(200);
  });
  it("tenant cannot read another tenant's lease, rent, payments or application", async () => {
    const o = await makeUser('owner'), t1 = await makeUser('tenant'), t2 = await makeUser('tenant');
    const s = await seedListing(o);
    const { leaseId, applicationId } = await readyLease(o, t1, s.unitId);
    await api().post(`${API}/leases/${leaseId}/activate`).set(auth(o));
    for (const p of [`/leases/${leaseId}`, `/leases/${leaseId}/rent-schedule`, `/leases/${leaseId}/payments`, `/leases/${leaseId}/deposit`])
      expect((await api().get(`${API}${p}`).set(auth(t2))).status).toBe(404);
    expect((await api().post(`${API}/applications/${applicationId}/transition`).set(auth(t2)).send({ to: 'withdrawn' })).status).toBe(404);
    expect((await api().get(`${API}/leases`).set(auth(t2))).body).toHaveLength(0);
    expect((await api().get(`${API}/leases/${leaseId}`).set(auth(t1))).status).toBe(200);
  });
  it('tenants cannot approve their own application or manage leases', async () => {
    const o = await makeUser('owner'), t = await makeUser('tenant');
    const s = await seedListing(o);
    const a = await api().post(`${API}/applications`).set(auth(t)).send({ unitId: s.unitId, desiredStart: '2027-01-01', desiredEnd: '2027-06-30', monthlyIncome: 1 });
    expect((await api().post(`${API}/applications/${a.body.id}/transition`).set(auth(t)).send({ to: 'approved' })).status).toBe(404);
    expect((await api().post(`${API}/leases`).set(auth(t)).send({ applicationId: a.body.id })).status).toBe(403);
  });
  it('facility manager sees only assigned-property maintenance, and not leases/applications', async () => {
    const o = await makeUser('owner'), t = await makeUser('tenant'), fm = await makeUser('facility_manager'), fm2 = await makeUser('facility_manager');
    const s = await seedListing(o);
    const { leaseId } = await readyLease(o, t, s.unitId);
    await api().post(`${API}/leases/${leaseId}/activate`).set(auth(o));
    await api().post(`${API}/properties/${s.propertyId}/facility-managers`).set(auth(o)).send({ userId: fm.id });
    const m = await api().post(`${API}/maintenance`).set(auth(t)).send({ category: 'plumbing', priority: 'high', description: 'Leaking sink' });
    expect(m.status).toBe(201);
    expect((await api().get(`${API}/maintenance`).set(auth(fm))).body).toHaveLength(1);
    expect((await api().get(`${API}/maintenance`).set(auth(fm2))).body).toHaveLength(0);
    expect((await api().get(`${API}/maintenance/${m.body.id}`).set(auth(fm2))).status).toBe(404);
    expect((await api().get(`${API}/leases/${leaseId}`).set(auth(fm))).status).toBe(404);
    // assignment: only to FM of this property; work flow state machine
    expect((await api().post(`${API}/maintenance/${m.body.id}/assign`).set(auth(o)).send({ assigneeId: fm2.id })).status).toBe(400);
    expect((await api().post(`${API}/maintenance/${m.body.id}/assign`).set(auth(o)).send({ assigneeId: fm.id })).status).toBe(200);
    expect((await api().post(`${API}/maintenance/${m.body.id}/status`).set(auth(fm)).send({ to: 'resolved', resolution: 'x' })).status).toBe(409); // skip in_progress
    expect((await api().post(`${API}/maintenance/${m.body.id}/status`).set(auth(fm)).send({ to: 'in_progress' })).status).toBe(200);
    expect((await api().post(`${API}/maintenance/${m.body.id}/status`).set(auth(fm)).send({ to: 'resolved', resolution: 'Replaced washer', cost: 45.5 })).status).toBe(200);
    expect((await api().post(`${API}/maintenance/${m.body.id}/status`).set(auth(t)).send({ to: 'closed' })).status).toBe(200);
  });
  it('document access: only related parties; denials are audited', async () => {
    const o = await makeUser('owner'), o2 = await makeUser('owner'), t = await makeUser('tenant'), t2 = await makeUser('tenant'), fm = await makeUser('facility_manager');
    const s = await seedListing(o);
    await api().post(`${API}/properties/${s.propertyId}/facility-managers`).set(auth(o)).send({ userId: fm.id });
    const a = await api().post(`${API}/applications`).set(auth(t)).send({ unitId: s.unitId, desiredStart: '2027-01-01', desiredEnd: '2027-06-30', monthlyIncome: 1 });
    const up = await api().post(`${API}/documents`).set(auth(t)).send({ entityType: 'application', entityId: a.body.id, filename: 'id.txt', contentBase64: Buffer.from('synthetic').toString('base64') });
    expect(up.status).toBe(201);
    const dl = (u: any) => api().get(`${API}/documents/${up.body.id}/download`).set(auth(u));
    expect((await dl(t)).status).toBe(200); expect((await dl(o)).status).toBe(200);
    for (const u of [t2, o2, fm]) expect((await dl(u)).status).toBe(404);
    expect((await api().post(`${API}/documents`).set(auth(t2)).send({ entityType: 'application', entityId: a.body.id, filename: 'x.txt', contentBase64: 'AA==' })).status).toBe(404);
    expect((await api().post(`${API}/documents`).set(auth(t)).send({ entityType: 'application', entityId: a.body.id, filename: '../../etc/passwd', contentBase64: 'AA==' })).status).toBe(400);
    expect((await pool.query("SELECT count(*)::int c FROM audit_logs WHERE action='document.denied'")).rows[0].c).toBe(3);
  });
});

describe('payments & webhooks', () => {
  async function activeLease() {
    const o = await makeUser('owner'), t = await makeUser('tenant');
    const s = await seedListing(o);
    const { leaseId } = await readyLease(o, t, s.unitId);
    await api().post(`${API}/leases/${leaseId}/activate`).set(auth(o));
    const sched = (await api().get(`${API}/leases/${leaseId}/rent-schedule`).set(auth(t))).body;
    return { o, t, leaseId, sched };
  }
  it('idempotent payment creation; replay returns same payment; key reuse with different body rejected', async () => {
    const { t, leaseId, sched } = await activeLease();
    const body = { kind: 'rent', leaseId, scheduleId: sched[0].id, amount: 1500 };
    const k = { 'Idempotency-Key': 'key-1' };
    const [a, b] = await Promise.all([api().post(`${API}/payments`).set(auth(t)).set(k).send(body), api().post(`${API}/payments`).set(auth(t)).set(k).send(body)]);
    expect([a.body.id === b.body.id, [a.status, b.status].sort()]).toEqual([true, [200, 201]]);
    expect((await api().post(`${API}/payments`).set(auth(t)).set(k).send({ ...body, amount: 1 })).status).toBe(409);
    expect((await api().post(`${API}/payments`).set(auth(t)).send(body)).status).toBe(400);
  });
  it('webhook: rejects bad signature, applies once, ignores duplicates, flags amount mismatch', async () => {
    const { t, leaseId, sched } = await activeLease();
    const p = (await api().post(`${API}/payments`).set(auth(t)).set('Idempotency-Key', 'k2').send({ kind: 'rent', leaseId, scheduleId: sched[0].id, amount: 1500 })).body;
    const ev = { eventId: 'evt-1', providerRef: p.provider_ref, status: 'succeeded', amount: 1500 };
    expect((await post('/webhooks/payments', ev, { 'x-signature': 'deadbeef' })).status).toBe(401);
    expect((await post('/webhooks/payments', ev, { 'x-signature': sign(ev) })).body.result).toBe('applied');
    expect((await post('/webhooks/payments', ev, { 'x-signature': sign(ev) })).body.result).toBe('duplicate');
    let rs = (await api().get(`${API}/leases/${leaseId}/rent-schedule`).set(auth(t))).body;
    expect([rs[0].status, rs[0].paid_amount]).toEqual(['paid', '1500.00']);
    // mismatch on a second payment
    const p2 = (await api().post(`${API}/payments`).set(auth(t)).set('Idempotency-Key', 'k3').send({ kind: 'rent', leaseId, scheduleId: sched[1].id, amount: 1500 })).body;
    const bad = { eventId: 'evt-2', providerRef: p2.provider_ref, status: 'succeeded', amount: 1400 };
    expect((await post('/webhooks/payments', bad, { 'x-signature': sign(bad) })).body.result).toBe('mismatch');
    rs = (await api().get(`${API}/leases/${leaseId}/rent-schedule`).set(auth(t))).body;
    expect(rs[1].status).toBe('due');
    expect((await pool.query("SELECT count(*)::int c FROM audit_logs WHERE action='payment.mismatch'")).rows[0].c).toBe(1);
  });
  it('concurrent duplicate webhook deliveries apply money exactly once', async () => {
    const { t, leaseId, sched } = await activeLease();
    const p = (await api().post(`${API}/payments`).set(auth(t)).set('Idempotency-Key', 'k4').send({ kind: 'rent', leaseId, scheduleId: sched[0].id, amount: 1500 })).body;
    const ev = { eventId: 'evt-9', providerRef: p.provider_ref, status: 'succeeded', amount: 1500 };
    await Promise.all([1, 2, 3, 4, 5].map(() => post('/webhooks/payments', ev, { 'x-signature': sign(ev) })));
    expect((await pool.query('SELECT paid_amount FROM rent_schedules WHERE id=$1', [sched[0].id])).rows[0].paid_amount).toBe('1500.00');
  });
  it('deposit payment moves deposit to held; e-sign webhook needs valid HMAC', async () => {
    const { t, leaseId } = await activeLease();
    const p = (await api().post(`${API}/payments`).set(auth(t)).set('Idempotency-Key', 'dep').send({ kind: 'deposit', leaseId, amount: 1500 })).body;
    const ev = { eventId: crypto.randomUUID(), providerRef: p.provider_ref, status: 'succeeded', amount: 1500 };
    await post('/webhooks/payments', ev, { 'x-signature': sign(ev) });
    expect((await api().get(`${API}/leases/${leaseId}/deposit`).set(auth(t))).body.status).toBe('held');
    expect((await post('/webhooks/esign', { eventId: 'e', leaseId, status: 'signed' }, { 'x-signature': 'bad' })).status).toBe(401);
  });
});

describe('search', () => {
  it('filters, paginates and does radius search; hides leased units', async () => {
    const o = await makeUser('owner'), t = await makeUser('tenant');
    const near = await seedListing(o, { rent: 1000, lat: 30.27, lng: -97.74 });
    await seedListing(o, { rent: 3000, lat: 40.71, lng: -74.0, city: 'New York' });
    const r = await api().get(`${API}/listings?lat=30.26&lng=-97.74&radiusKm=10&sort=distance`);
    expect(r.body.total).toBe(1); expect(r.body.data[0].distance_km).toBeLessThan(5);
    expect((await api().get(`${API}/listings?minRent=2000`)).body.total).toBe(1);
    expect((await api().get(`${API}/listings?city=austin&amenities=parking`)).body.total).toBe(1);
    expect((await api().get(`${API}/listings?radiusKm=5`)).status).toBe(400);
    expect((await api().get(`${API}/listings?pageSize=1`)).body.data).toHaveLength(1);
    expect((await api().get(`${API}/listings?q=${encodeURIComponent("'; DROP TABLE users;--")}`)).status).toBe(200);
    const { leaseId } = await readyLease(o, t, near.unitId, '2027-01-01', '2027-12-31');
    await api().post(`${API}/leases/${leaseId}/activate`).set(auth(o));
    expect((await api().get(`${API}/listings?city=austin`)).body.total).toBe(0);
  });
});

describe('sandbox helpers (UI stand-ins for providers)', () => {
  it('tenant on the lease can sign and settle; others cannot; hidden when disabled', async () => {
    const o = await makeUser('owner'), t = await makeUser('tenant'), t2 = await makeUser('tenant');
    const s = await seedListing(o);
    const a = await api().post(`${API}/applications`).set(auth(t)).send({ unitId: s.unitId, desiredStart: '2027-01-01', desiredEnd: '2027-03-31', monthlyIncome: 5000 });
    for (const to of ['under_review', 'approved']) await api().post(`${API}/applications/${a.body.id}/transition`).set(auth(o)).send({ to });
    const lease = (await api().post(`${API}/leases`).set(auth(o)).send({ applicationId: a.body.id })).body;
    await api().post(`${API}/leases/${lease.id}/send-for-signature`).set(auth(o));
    expect((await api().post(`${API}/sandbox/esign/${lease.id}/sign`).set(auth(t2))).status).toBe(404);
    expect((await api().post(`${API}/sandbox/esign/${lease.id}/sign`).set(auth(t))).body.received).toBe(true);
    expect((await api().post(`${API}/sandbox/esign/${lease.id}/sign`).set(auth(t))).body.duplicate).toBe(true);
    expect((await api().post(`${API}/leases/${lease.id}/activate`).set(auth(o))).status).toBe(201);
    const sched = (await api().get(`${API}/leases/${lease.id}/rent-schedule`).set(auth(t))).body;
    const p = (await api().post(`${API}/payments`).set(auth(t)).set('Idempotency-Key', 'sb1').send({ kind: 'rent', leaseId: lease.id, scheduleId: sched[0].id, amount: 1500 })).body;
    expect((await api().post(`${API}/sandbox/payments/${p.provider_ref}/settle`).set(auth(t2))).status).toBe(404);
    expect((await api().post(`${API}/sandbox/payments/${p.provider_ref}/settle`).set(auth(t))).body.result).toBe('applied');
    process.env.SANDBOX_ENABLED = 'false';
    expect((await api().post(`${API}/sandbox/payments/${p.provider_ref}/settle`).set(auth(t))).status).toBe(404);
    process.env.SANDBOX_ENABLED = 'true';
  });
});
