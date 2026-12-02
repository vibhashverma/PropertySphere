/**
 * Incident simulations (Assessment 15). Each test asserts the CORRECT behaviour. They were first run against the code as
 * it stood before the fixes (evidence/assessment-15-incidents/before-fix.txt) — the failures ARE the reproduction —
 * and re-run after the fixes (after-fix.txt). `snap()` prints the database state used during root-cause inspection.
 */
import crypto from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { API, api, auth, makeUser, readyLease, resetDb, seedListing, sign, type Actor } from './helpers.js';
import { pool } from '../src/db/pool.js';
import { drain } from '../src/jobs/worker.js';

beforeEach(resetDb);
const snap = async (label: string, sql: string, params: unknown[] = []) => {
  const { rows } = await pool.query(sql, params);
  console.log(`[snapshot] ${label}: ${JSON.stringify(rows)}`);
  return rows;
};
const hook = (path: string, body: object) =>
  api().post(`${API}${path}`).set('content-type', 'application/json').set('x-signature', sign(body)).send(JSON.stringify(body));
const applyBody = (unitId: string, start = '2027-01-01', end = '2027-06-30') => ({ unitId, desiredStart: start, desiredEnd: end, monthlyIncome: 5000 });
const approve = async (o: Actor, id: string) => { for (const to of ['under_review', 'approved']) await api().post(`${API}/applications/${id}/transition`).set(auth(o)).send({ to }); };

// ------------------------------------------------------------------------------------------------
describe('INC-001 incorrect availability: a leased unit still looks rentable', () => {
  it('detail page, visits and applications all refuse a unit that is under an active lease', async () => {
    const o = await makeUser('owner'), t1 = await makeUser('tenant'), t2 = await makeUser('tenant');
    const s = await seedListing(o);
    const { leaseId } = await readyLease(o, t1, s.unitId, '2027-01-01', '2027-12-31');
    await api().post(`${API}/leases/${leaseId}/activate`).set(auth(o));
    await snap('active lease on unit', "SELECT id,status,start_date,end_date FROM leases WHERE unit_id=$1", [s.unitId]);
    await snap('listing still published', "SELECT id,status FROM listings WHERE id=$1", [s.listingId]);

    const search = await api().get(`${API}/listings?city=Austin`);
    expect(search.body.total).toBe(0);                                        // search already hid it
    const detail = await api().get(`${API}/listings/${s.listingId}`);
    console.log('[observed] GET /listings/:id ->', detail.status, JSON.stringify({ available: detail.body.available }));
    expect(detail.body.available).toBe(false);                                // ...but the detail page claimed nothing
    const visit = await api().post(`${API}/listings/${s.listingId}/visits`).set(auth(t2)).send({ scheduledAt: new Date(Date.now() + 864e5).toISOString() });
    console.log('[observed] POST visit ->', visit.status);
    expect(visit.status).toBe(409);
    const app2 = await api().post(`${API}/applications`).set(auth(t2)).send(applyBody(s.unitId, '2027-03-01', '2027-09-01'));
    console.log('[observed] POST application (overlapping dates) ->', app2.status, app2.body.error?.code);
    expect(app2.status).toBe(409); expect(app2.body.error.code).toBe('unit_not_available');
  });

  it('dates after the lease ends are still bookable', async () => {
    const o = await makeUser('owner'), t1 = await makeUser('tenant'), t2 = await makeUser('tenant');
    const s = await seedListing(o);
    const { leaseId } = await readyLease(o, t1, s.unitId, '2027-01-01', '2027-06-30');
    await api().post(`${API}/leases/${leaseId}/activate`).set(auth(o));
    const ok = await api().post(`${API}/applications`).set(auth(t2)).send(applyBody(s.unitId, '2027-07-01', '2027-12-31'));
    expect(ok.status).toBe(201);
  });

  it('activating a lease automatically rejects competing open applications for the overlapping period (and tells them)', async () => {
    const o = await makeUser('owner'), t1 = await makeUser('tenant'), t2 = await makeUser('tenant'), t3 = await makeUser('tenant');
    const s = await seedListing(o);
    const b = (await api().post(`${API}/applications`).set(auth(t2)).send(applyBody(s.unitId, '2027-03-01', '2027-09-30'))).body;     // overlaps
    const c = (await api().post(`${API}/applications`).set(auth(t3)).send(applyBody(s.unitId, '2028-01-01', '2028-06-30'))).body;     // does not
    const { leaseId } = await readyLease(o, t1, s.unitId, '2027-01-01', '2027-12-31');
    await api().post(`${API}/leases/${leaseId}/activate`).set(auth(o));
    const rows = await snap('competing applications after activation', 'SELECT id,status,decision_reason FROM applications WHERE id = ANY($1) ORDER BY id', [[b.id, c.id]]);
    expect(rows.find((r) => r.id === b.id).status).toBe('rejected');
    expect(rows.find((r) => r.id === b.id).decision_reason).toMatch(/leased/i);
    expect(rows.find((r) => r.id === c.id).status).toBe('submitted');
    await drain();
    const n = (await api().get(`${API}/notifications`).set(auth(t2))).body.data.map((x: any) => x.kind);
    expect(n).toContain('application.rejected');
    expect((await pool.query('SELECT count(*)::int c FROM application_history WHERE application_id=$1 AND to_status=$2', [b.id, 'rejected'])).rows[0].c).toBe(1);
  });
});

// ------------------------------------------------------------------------------------------------
describe('INC-002 duplicate application', () => {
  it('a client retry after a timeout gets the ORIGINAL application back (Idempotency-Key), not a confusing 409', async () => {
    const o = await makeUser('owner'), t = await makeUser('tenant'); const s = await seedListing(o);
    const first = await api().post(`${API}/applications`).set(auth(t)).set('Idempotency-Key', 'k-1').send(applyBody(s.unitId));
    const retry = await api().post(`${API}/applications`).set(auth(t)).set('Idempotency-Key', 'k-1').send(applyBody(s.unitId));
    console.log('[observed] first', first.status, 'retry', retry.status, retry.body.error?.code ?? retry.body.replay);
    expect(first.status).toBe(201);
    expect(retry.status).toBe(200); expect(retry.body.id).toBe(first.body.id); expect(retry.body.replay).toBe(true);
    const bare = await api().post(`${API}/applications`).set(auth(t)).send(applyBody(s.unitId));
    expect(bare.status).toBe(409);                                              // a different, key-less request is a true duplicate
    expect((await api().post(`${API}/applications`).set(auth(t)).set('Idempotency-Key', 'k-1').send(applyBody(s.unitId, '2027-02-01'))).status).toBe(409); // same key, different body
  });

  it('five concurrent submits with one key produce exactly one row and one id', async () => {
    const o = await makeUser('owner'), t = await makeUser('tenant'); const s = await seedListing(o);
    const rs = await Promise.all([1, 2, 3, 4, 5].map(() => api().post(`${API}/applications`).set(auth(t)).set('Idempotency-Key', 'burst').send(applyBody(s.unitId))));
    expect(new Set(rs.map((r) => r.body.id)).size).toBe(1);
    expect((await pool.query('SELECT count(*)::int c FROM applications')).rows[0].c).toBe(1);
  });

  it('a double-clicked visit request creates one visit', async () => {
    const o = await makeUser('owner'), t = await makeUser('tenant'); const s = await seedListing(o);
    const at = new Date(Date.now() + 864e5).toISOString();
    const rs = await Promise.all([1, 2, 3].map(() => api().post(`${API}/listings/${s.listingId}/visits`).set(auth(t)).send({ scheduledAt: at })));
    await snap('visits', 'SELECT id,status,scheduled_at FROM visits');
    expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
    expect((await pool.query('SELECT count(*)::int c FROM visits')).rows[0].c).toBe(1);
  });

  describe('schema drift (INJECTED FAULT: database restored from a backup that lacks the unique index)', () => {
    afterEach(async () => { // always leave the shared test database with its invariants intact
      await pool.query('TRUNCATE users RESTART IDENTITY CASCADE');
      await pool.query("CREATE UNIQUE INDEX IF NOT EXISTS applications_open_uq ON applications(unit_id, applicant_id) WHERE status IN ('submitted','under_review','approved')");
    });
    it('is detected by /ready, duplicates are cleaned with an audit trail, and the index can be restored', async () => {
      const o = await makeUser('owner'), t = await makeUser('tenant'); const s = await seedListing(o);
      await pool.query('DROP INDEX applications_open_uq');                                    // the injected fault
      const rs = await Promise.all([1, 2, 3].map(() => api().post(`${API}/applications`).set(auth(t)).send(applyBody(s.unitId))));
      const dup = await snap('duplicate open applications (REPRODUCED)', "SELECT id,status,created_at FROM applications WHERE unit_id=$1 AND applicant_id=$2 ORDER BY created_at,id", [s.unitId, t.id]);
      console.log('[observed] statuses with index missing:', rs.map((r) => r.status));
      expect(dup.length).toBeGreaterThan(1);                                                  // the incident: duplicates exist

      const ready = await api().get('/ready');
      console.log('[observed] /ready ->', ready.status, JSON.stringify(ready.body));
      expect(ready.status).toBe(503); expect(ready.body.status).toBe('schema_drift'); expect(ready.body.missing).toContain('applications_open_uq');

      await expect(pool.query("CREATE UNIQUE INDEX applications_open_uq ON applications(unit_id, applicant_id) WHERE status IN ('submitted','under_review','approved')"))
        .rejects.toMatchObject({ code: '23505' });                                            // cannot restore while duplicates exist
      const { dedupeOpenApplications } = await import('../src/db/maintenance.js');
      const res = await dedupeOpenApplications(pool);
      console.log('[observed] dedupe result:', JSON.stringify(res));
      expect(res.withdrawn).toBe(dup.length - 1);
      const left = await snap('after cleanup', "SELECT status,count(*)::int c FROM applications GROUP BY status");
      expect(left.find((r) => r.status === 'submitted').c).toBe(1);                           // earliest kept
      expect((await pool.query("SELECT count(*)::int c FROM application_history WHERE reason LIKE 'duplicate cleanup%'")).rows[0].c).toBe(res.withdrawn);
      await pool.query("CREATE UNIQUE INDEX applications_open_uq ON applications(unit_id, applicant_id) WHERE status IN ('submitted','under_review','approved')");
      expect((await api().get('/ready')).status).toBe(200);
    });
  });
});

// ------------------------------------------------------------------------------------------------
describe('INC-003 rent payment mismatch', () => {
  async function activeLease() {
    const o = await makeUser('owner'), t = await makeUser('tenant'); const s = await seedListing(o);
    const { leaseId } = await readyLease(o, t, s.unitId, '2027-01-01', '2027-03-31');
    await api().post(`${API}/leases/${leaseId}/activate`).set(auth(o));
    const sched = (await api().get(`${API}/leases/${leaseId}/rent-schedule`).set(auth(t))).body;
    return { o, t, leaseId, sched };
  }
  const pay = (t: Actor, leaseId: string, scheduleId: string, amount: number, key: string) =>
    api().post(`${API}/payments`).set(auth(t)).set('Idempotency-Key', key).send({ kind: 'rent', leaseId, scheduleId, amount });

  it('refuses payments above the outstanding balance, on paid installments, and when in-flight payments already cover it', async () => {
    const { t, leaseId, sched } = await activeLease();
    const big = await pay(t, leaseId, sched[0].id, 99999, 'a');
    console.log('[observed] pay 99999 on a 1500 installment ->', big.status, big.body.error?.code ?? 'ACCEPTED');
    expect(big.status).toBe(409); expect(big.body.error.code).toBe('exceeds_outstanding');
    const p1 = await pay(t, leaseId, sched[0].id, 1500, 'b'); expect(p1.status).toBe(201);
    const p2 = await pay(t, leaseId, sched[0].id, 1500, 'c');                      // first still pending -> would double charge
    expect(p2.status).toBe(409); expect(p2.body.error.code).toBe('exceeds_outstanding');
    const ev = { eventId: 'e1', providerRef: p1.body.provider_ref, status: 'succeeded', amount: 1500 };
    await hook('/webhooks/payments', ev);
    const again = await pay(t, leaseId, sched[0].id, 1, 'd');
    expect(again.status).toBe(409); expect(again.body.error.code).toBe('already_paid');
  });

  it('a deposit can only be paid in full: a partial payment can no longer mark it as held', async () => {
    const { t, leaseId } = await activeLease();
    const part = await api().post(`${API}/payments`).set(auth(t)).set('Idempotency-Key', 'dep-1').send({ kind: 'deposit', leaseId, amount: 100 });
    console.log('[observed] partial deposit payment ->', part.status, part.body.error?.code ?? 'ACCEPTED');
    expect(part.status).toBe(409); expect(part.body.error.code).toBe('deposit_amount_mismatch');
    const full = await api().post(`${API}/payments`).set(auth(t)).set('Idempotency-Key', 'dep-2').send({ kind: 'deposit', leaseId, amount: 1500 });
    expect(full.status).toBe(201);
  });

  it('a late "succeeded" callback for a payment the reconciler already expired is APPLIED and flagged, not dropped', async () => {
    const { t, leaseId, sched } = await activeLease();
    const p = (await pay(t, leaseId, sched[0].id, 1500, 'late')).body;
    await pool.query("UPDATE payments SET created_at = now() - interval '3 days' WHERE id=$1", [p.id]);
    const { handlers } = await import('../src/jobs/handlers.js');
    await handlers['payments.reconcile']({}, {} as any);
    await snap('payment after reconcile', 'SELECT status,failure_reason FROM payments WHERE id=$1', [p.id]);
    const r = await hook('/webhooks/payments', { eventId: 'late-1', providerRef: p.provider_ref, status: 'succeeded', amount: 1500 });
    console.log('[observed] late webhook ->', r.status, JSON.stringify(r.body));
    expect(r.body.result).toBe('applied_late');
    const inst = await snap('installment', 'SELECT status,paid_amount FROM rent_schedules WHERE id=$1', [sched[0].id]);
    expect(inst[0]).toEqual({ status: 'paid', paid_amount: '1500.00' });
    expect((await pool.query("SELECT count(*)::int c FROM audit_logs WHERE action='payment.late_settlement'")).rows[0].c).toBe(1);
  });

  it('legacy overlapping pending payments settle without over-crediting; the excess is audited; ledger reconciles', async () => {
    const { t, leaseId, sched } = await activeLease();
    for (const ref of ['sbx_legacy1', 'sbx_legacy2'])                                  // rows created before the new guards existed
      await pool.query("INSERT INTO payments(lease_id,schedule_id,kind,amount,provider_ref,idempotency_key,created_by) VALUES ($1,$2,'rent',1500,$3,$3,$4)", [leaseId, sched[0].id, ref, t.id]);
    for (const [i, ref] of ['sbx_legacy1', 'sbx_legacy2'].entries()) await hook('/webhooks/payments', { eventId: `lg-${i}`, providerRef: ref, status: 'succeeded', amount: 1500 });
    const inst = await snap('installment after two settlements', 'SELECT status,paid_amount,amount FROM rent_schedules WHERE id=$1', [sched[0].id]);
    console.log('[observed] paid_amount =', inst[0].paid_amount, '(installment amount', inst[0].amount + ')');
    expect(inst[0].paid_amount).toBe('1500.00');
    const over = await snap('overpayment audit', "SELECT detail FROM audit_logs WHERE action='payment.overpayment'");
    expect(over).toHaveLength(1); expect(over[0].detail.excess).toBe('1500.00');
    const { handlers } = await import('../src/jobs/handlers.js');
    expect(await handlers['payments.reconcile']({}, {} as any)).toMatchObject({ mismatches: 0 });
  });
});

// ------------------------------------------------------------------------------------------------
describe('INC-004 document exposure', () => {
  async function withDoc() {
    const o = await makeUser('owner'), t = await makeUser('tenant'), b = await makeUser('broker'), admin = await makeUser('admin');
    const s = await seedListing(o);
    await api().post(`${API}/properties/${s.propertyId}/brokers`).set(auth(o)).send({ userId: b.id });
    const a = (await api().post(`${API}/applications`).set(auth(t)).send(applyBody(s.unitId))).body;
    const d = (await api().post(`${API}/documents`).set(auth(t)).send({ entityType: 'application', entityId: a.id, filename: 'passport-synthetic.txt', contentBase64: Buffer.from('SYNTHETIC-SENSITIVE').toString('base64') })).body;
    return { o, t, b, admin, d };
  }

  it('a deactivated account loses access immediately (live access token cannot download documents)', async () => {
    const { b, admin, d } = await withDoc();
    expect((await api().get(`${API}/documents/${d.id}/download`).set(auth(b))).status).toBe(200);
    const off = await api().post(`${API}/auth/admin/users/${b.id}/deactivate`).set(auth(admin));
    console.log('[observed] deactivate ->', off.status);
    expect(off.status).toBe(204);
    const after = await api().get(`${API}/documents/${d.id}/download`).set(auth(b));    // same, still-unexpired token
    console.log('[observed] download with the old token after deactivation ->', after.status, after.body.error?.code ?? 'SERVED');
    expect(after.status).toBe(401); expect(after.body.error.code).toBe('account_disabled');
    expect((await api().get(`${API}/properties`).set(auth(b))).status).toBe(401);
    const login = await api().post(`${API}/auth/login`).send({ email: b.email, password: 'Password123!' });
    expect(login.status).toBe(401);
    expect((await pool.query('SELECT count(*)::int c FROM refresh_tokens WHERE user_id=$1 AND revoked_at IS NULL', [b.id])).rows[0].c).toBe(0);
    await api().post(`${API}/auth/admin/users/${b.id}/reactivate`).set(auth(admin));
    expect((await api().get(`${API}/documents/${d.id}/download`).set(auth(b))).status).toBe(200);
  });

  it('only admins can deactivate, never themselves', async () => {
    const { t, admin } = await withDoc();
    expect((await api().post(`${API}/auth/admin/users/${t.id}/deactivate`).set(auth(t))).status).toBe(403);
    expect((await api().post(`${API}/auth/admin/users/${admin.id}/deactivate`).set(auth(admin))).status).toBe(409);
  });

  it('role changes take effect immediately (role is read from the database, not trusted from the token)', async () => {
    const { o, d } = await withDoc();
    expect((await api().get(`${API}/documents/${d.id}/download`).set(auth(o))).status).toBe(200);
    await pool.query("UPDATE users SET role='tenant' WHERE id=$1", [o.id]);               // demoted while holding an owner token
    expect((await api().post(`${API}/properties`).set(auth(o)).send({ name: 'x', propertyType: 'house', addressLine: 'a', city: 'b' })).status).toBe(403);
    expect((await api().get(`${API}/documents/${d.id}/download`).set(auth(o))).status).toBe(404);
  });

  it('every download and every denial is attributable (blast-radius query works)', async () => {
    const { t, o, d } = await withDoc();
    const stranger = await makeUser('tenant');
    await api().get(`${API}/documents/${d.id}/download`).set(auth(t));
    await api().get(`${API}/documents/${d.id}/download`).set(auth(o));
    await api().get(`${API}/documents/${d.id}/download`).set(auth(stranger));
    const rows = await snap('who touched the document', "SELECT action, actor_id IS NOT NULL AS has_actor, request_id IS NOT NULL AS has_request FROM audit_logs WHERE entity_id=$1 AND action LIKE 'document.%' ORDER BY id", [d.id]);
    expect(rows.map((r) => r.action)).toEqual(['document.upload', 'document.download', 'document.download', 'document.denied']);
    expect(rows.every((r) => r.has_actor && r.has_request)).toBe(true);
  });

  it('logs never contain tokens, document contents or raw bodies', async () => {
    const prev = process.env.NODE_ENV; process.env.NODE_ENV = 'production';
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const { t, d } = await withDoc();
      await api().get(`${API}/documents/${d.id}/download`).set(auth(t));
      await api().post(`${API}/auth/login`).send({ email: t.email, password: 'Password123!' });
      await api().post(`${API}/auth/login`).send({ email: t.email, password: 'wrong-Password-1' });
      const out = spy.mock.calls.map((c) => String(c[0])).join('\n');
      expect(out.length).toBeGreaterThan(0);
      for (const secret of [t.token, 'SYNTHETIC-SENSITIVE', 'Password123!', 'wrong-Password-1', Buffer.from('SYNTHETIC-SENSITIVE').toString('base64')]) expect(out).not.toContain(secret);
    } finally { spy.mockRestore(); process.env.NODE_ENV = prev; }
  });
});

// ------------------------------------------------------------------------------------------------
describe('INC-005 failed lease workflow', () => {
  async function toPendingSignature() {
    const o = await makeUser('owner'), t = await makeUser('tenant'); const s = await seedListing(o);
    const a = (await api().post(`${API}/applications`).set(auth(t)).send(applyBody(s.unitId))).body;
    await approve(o, a.id);
    const lease = (await api().post(`${API}/leases`).set(auth(o)).send({ applicationId: a.id })).body;
    await api().post(`${API}/leases/${lease.id}/send-for-signature`).set(auth(o));
    return { o, t, s, leaseId: lease.id as string };
  }

  it('a declined signature is recoverable: re-send, tenant signs the new request, lease activates', async () => {
    const { o, t, leaseId } = await toPendingSignature();
    await hook('/webhooks/esign', { eventId: 'decl-1', leaseId, status: 'declined' });
    await snap('after decline', 'SELECT status,signature_status FROM leases WHERE id=$1', [leaseId]);
    expect((await api().post(`${API}/leases/${leaseId}/activate`).set(auth(o))).status).toBe(409);
    const resend = await api().post(`${API}/leases/${leaseId}/send-for-signature`).set(auth(o));
    console.log('[observed] resend ->', resend.status, resend.body.signature_status);
    expect(resend.body.signature_status).toBe('sent');
    const sign1 = await api().post(`${API}/sandbox/esign/${leaseId}/sign`).set(auth(t));
    console.log('[observed] sandbox sign on 2nd request ->', JSON.stringify(sign1.body));
    expect(sign1.body.duplicate).toBe(false);                                      // must not be swallowed as a duplicate of attempt 1
    expect((await api().post(`${API}/leases/${leaseId}/activate`).set(auth(o))).status).toBe(201);
    expect((await pool.query("SELECT count(*)::int c FROM lease_history WHERE lease_id=$1 AND reason LIKE '%re-sent%'", [leaseId])).rows[0].c).toBe(1);
  });

  it('an out-of-order "signed" event cannot overturn a decline', async () => {
    const { leaseId } = await toPendingSignature();
    await hook('/webhooks/esign', { eventId: 'decl-2', leaseId, status: 'declined' });
    const late = await hook('/webhooks/esign', { eventId: 'sig-late', leaseId, status: 'signed' });
    console.log('[observed] stale signed after declined ->', late.status, late.body.error?.code ?? JSON.stringify(late.body));
    expect(late.status).toBe(409);
    expect((await pool.query('SELECT signature_status FROM leases WHERE id=$1', [leaseId])).rows[0].signature_status).toBe('declined');
  });

  it('a lease whose term has already ended cannot be activated; the rejection is audited; nothing is written', async () => {
    const o = await makeUser('owner'), t = await makeUser('tenant'); const s = await seedListing(o);
    const a = (await api().post(`${API}/applications`).set(auth(t)).send(applyBody(s.unitId, '2020-01-01', '2020-06-30'))).body;
    await approve(o, a.id);
    const lease = (await api().post(`${API}/leases`).set(auth(o)).send({ applicationId: a.id })).body;
    await api().post(`${API}/leases/${lease.id}/send-for-signature`).set(auth(o));
    await hook('/webhooks/esign', { eventId: crypto.randomUUID(), leaseId: lease.id, status: 'signed' });
    const r = await api().post(`${API}/leases/${lease.id}/activate`).set(auth(o));
    console.log('[observed] activate past-term lease ->', r.status, r.body.error?.code ?? r.body.status);
    expect(r.status).toBe(409); expect(r.body.error.code).toBe('lease_period_ended');
    expect((await pool.query('SELECT count(*)::int c FROM rent_schedules')).rows[0].c).toBe(0);
    expect((await pool.query('SELECT status FROM leases WHERE id=$1', [lease.id])).rows[0].status).toBe('pending_signature');
    const au = await snap('activation rejection audit', "SELECT action, detail FROM audit_logs WHERE action='lease.activation_rejected'");
    expect(au).toHaveLength(1); expect(au[0].detail.code).toBe('lease_period_ended');
  });
});
