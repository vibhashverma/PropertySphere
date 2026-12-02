import { beforeEach, describe, expect, it } from 'vitest';
import { API, api, auth, makeUser, readyLease, resetDb, seedListing } from './helpers.js';
import { pool } from '../src/db/pool.js';
import { monthlyDueDates } from '../src/modules/leasing.js';

beforeEach(resetDb);

describe('capstone: no overlapping active leases / application != tenancy', () => {
  it('activates a signed lease from an approved application and builds rent schedule + deposit', async () => {
    const owner = await makeUser('owner'), tenant = await makeUser('tenant');
    const { unitId } = await seedListing(owner);
    const { leaseId } = await readyLease(owner, tenant, unitId);
    const r = await api().post(`${API}/leases/${leaseId}/activate`).set(auth(owner));
    expect(r.status).toBe(201);
    expect(r.body.status).toBe('active');
    const rs = await api().get(`${API}/leases/${leaseId}/rent-schedule`).set(auth(tenant));
    expect(rs.body).toHaveLength(6);
    expect((await api().get(`${API}/leases/${leaseId}/deposit`).set(auth(tenant))).body.status).toBe('pending');
  });

  it('application alone never creates a tenancy: lease cannot be created from unapproved application', async () => {
    const owner = await makeUser('owner'), tenant = await makeUser('tenant');
    const { unitId } = await seedListing(owner);
    const a = await api().post(`${API}/applications`).set(auth(tenant)).send({ unitId, desiredStart: '2027-01-01', desiredEnd: '2027-06-30', monthlyIncome: 4000 });
    const r = await api().post(`${API}/leases`).set(auth(owner)).send({ applicationId: a.body.id });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('application_not_approved');
    // tenant cannot maintenance-request without active lease
    const m = await api().post(`${API}/maintenance`).set(auth(tenant)).send({ category: 'plumbing', description: 'leak' });
    expect(m.status).toBe(403);
  });

  it('cannot activate before contract steps are complete', async () => {
    const owner = await makeUser('owner'), tenant = await makeUser('tenant');
    const { unitId } = await seedListing(owner);
    const a = await api().post(`${API}/applications`).set(auth(tenant)).send({ unitId, desiredStart: '2027-01-01', desiredEnd: '2027-06-30', monthlyIncome: 4000 });
    for (const to of ['under_review', 'approved']) await api().post(`${API}/applications/${a.body.id}/transition`).set(auth(owner)).send({ to });
    const lease = await api().post(`${API}/leases`).set(auth(owner)).send({ applicationId: a.body.id });
    let r = await api().post(`${API}/leases/${lease.body.id}/activate`).set(auth(owner));
    expect(r.status).toBe(409); expect(r.body.error.code).toBe('contract_incomplete');
    await api().post(`${API}/leases/${lease.body.id}/send-for-signature`).set(auth(owner));
    r = await api().post(`${API}/leases/${lease.body.id}/activate`).set(auth(owner)); // sent but not signed
    expect(r.status).toBe(409); expect(r.body.error.code).toBe('contract_incomplete');
  });

  it('rejects an overlapping active lease on the same unit; allows non-overlapping', async () => {
    const owner = await makeUser('owner'), t1 = await makeUser('tenant'), t2 = await makeUser('tenant'), t3 = await makeUser('tenant');
    const { unitId } = await seedListing(owner);
    // all three are prepared while the unit is still free (applications are refused once an overlapping lease is active)
    const l1 = await readyLease(owner, t1, unitId, '2027-01-01', '2027-06-30');
    const l2 = await readyLease(owner, t2, unitId, '2027-06-30', '2027-12-31'); // shares boundary day 06-30
    const l3 = await readyLease(owner, t3, unitId, '2027-07-01', '2027-12-31'); // adjacent to l1, overlaps l2
    expect((await api().post(`${API}/leases/${l1.leaseId}/activate`).set(auth(owner))).status).toBe(201);
    // INC-001: activation closed out l2 (overlapping) automatically and left l3 (adjacent) alone
    expect((await pool.query('SELECT status FROM applications WHERE id=$1', [l2.applicationId])).rows[0].status).toBe('rejected');
    expect((await pool.query('SELECT status FROM leases WHERE id=$1', [l2.leaseId])).rows[0].status).toBe('terminated');
    expect((await pool.query('SELECT status FROM applications WHERE id=$1', [l3.applicationId])).rows[0].status).toBe('approved');
    // defence in depth: even if l2 were somehow resurrected (stale data / manual edit), activation still refuses the overlap
    await pool.query("UPDATE applications SET status='approved' WHERE id=$1", [l2.applicationId]);
    await pool.query("UPDATE leases SET status='pending_signature' WHERE id=$1", [l2.leaseId]);
    const r = await api().post(`${API}/leases/${l2.leaseId}/activate`).set(auth(owner));
    expect(r.status).toBe(409); expect(r.body.error.code).toBe('lease_overlap');
    expect((await api().post(`${API}/leases/${l3.leaseId}/activate`).set(auth(owner))).status).toBe(201);
  });

  it('DB exclusion constraint blocks overlap even if application code is bypassed', async () => {
    const owner = await makeUser('owner'), t1 = await makeUser('tenant'), t2 = await makeUser('tenant');
    const { unitId } = await seedListing(owner);
    await pool.query("INSERT INTO leases(unit_id,tenant_id,start_date,end_date,monthly_rent,status) VALUES ($1,$2,'2027-01-01','2027-12-31',100,'active')", [unitId, t1.id]);
    await expect(pool.query("INSERT INTO leases(unit_id,tenant_id,start_date,end_date,monthly_rent,status) VALUES ($1,$2,'2027-06-01','2027-08-31',100,'active')", [unitId, t2.id]))
      .rejects.toMatchObject({ code: '23P01' });
  });

  it('two simultaneous activations of competing leases: exactly one wins', async () => {
    const owner = await makeUser('owner'), t1 = await makeUser('tenant'), t2 = await makeUser('tenant');
    const { unitId } = await seedListing(owner);
    const a = await readyLease(owner, t1, unitId, '2027-01-01', '2027-12-31');
    const b = await readyLease(owner, t2, unitId, '2027-03-01', '2027-09-30');
    const res = await Promise.all([a, b].map((x) => api().post(`${API}/leases/${x.leaseId}/activate`).set(auth(owner))));
    expect(res.map((r) => r.status).sort()).toEqual([201, 409]);
    const { rows } = await pool.query("SELECT count(*)::int c FROM leases WHERE unit_id=$1 AND status='active'", [unitId]);
    expect(rows[0].c).toBe(1);
  });

  it('duplicate / retried activation is idempotent: one lease, one schedule', async () => {
    const owner = await makeUser('owner'), tenant = await makeUser('tenant');
    const { unitId } = await seedListing(owner);
    const { leaseId } = await readyLease(owner, tenant, unitId);
    const rs = await Promise.all([1, 2, 3, 4].map(() => api().post(`${API}/leases/${leaseId}/activate`).set(auth(owner))));
    expect(rs.every((r) => r.status === 201 || r.status === 200)).toBe(true);
    expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
    const { rows } = await pool.query('SELECT count(*)::int c FROM rent_schedules WHERE lease_id=$1', [leaseId]);
    expect(rows[0].c).toBe(6);
  });

  it('two simultaneous applications by the same applicant: only one is stored', async () => {
    const owner = await makeUser('owner'), tenant = await makeUser('tenant');
    const { unitId } = await seedListing(owner);
    const body = { unitId, desiredStart: '2027-01-01', desiredEnd: '2027-06-30', monthlyIncome: 3000 };
    const rs = await Promise.all([1, 2, 3].map(() => api().post(`${API}/applications`).set(auth(tenant)).send(body)));
    expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
    expect(rs.filter((r) => r.status === 409 && r.body.error.code === 'duplicate_application')).toHaveLength(2);
  });

  it('renewal starts the day after, is idempotent and needs its own signature + activation', async () => {
    const owner = await makeUser('owner'), tenant = await makeUser('tenant');
    const { unitId } = await seedListing(owner);
    const { leaseId } = await readyLease(owner, tenant, unitId, '2027-01-01', '2027-06-30');
    await api().post(`${API}/leases/${leaseId}/activate`).set(auth(owner));
    const r1 = await api().post(`${API}/leases/${leaseId}/renew`).set(auth(owner)).send({ newEndDate: '2027-12-31' });
    const r2 = await api().post(`${API}/leases/${leaseId}/renew`).set(auth(owner)).send({ newEndDate: '2027-12-31' });
    expect(r1.status).toBe(201); expect(r1.body.start_date).toBe('2027-07-01'); expect(r2.body.id).toBe(r1.body.id);
    expect((await api().post(`${API}/leases/${r1.body.id}/activate`).set(auth(owner))).status).toBe(409);
  });

  it('failed activation leaves data valid (no schedule rows, lease unchanged)', async () => {
    const owner = await makeUser('owner'), tenant = await makeUser('tenant');
    const { unitId } = await seedListing(owner);
    const a = await api().post(`${API}/applications`).set(auth(tenant)).send({ unitId, desiredStart: '2027-01-01', desiredEnd: '2027-06-30', monthlyIncome: 4000 });
    for (const to of ['under_review', 'approved']) await api().post(`${API}/applications/${a.body.id}/transition`).set(auth(owner)).send({ to });
    const lease = await api().post(`${API}/leases`).set(auth(owner)).send({ applicationId: a.body.id });
    await api().post(`${API}/leases/${lease.body.id}/activate`).set(auth(owner));
    expect((await pool.query('SELECT count(*)::int c FROM rent_schedules')).rows[0].c).toBe(0);
    expect((await pool.query('SELECT status FROM leases WHERE id=$1', [lease.body.id])).rows[0].status).toBe('draft');
  });

  it('expiry sweep expires ended leases and flags overdue rent (idempotent)', async () => {
    const owner = await makeUser('owner'), tenant = await makeUser('tenant');
    const { unitId } = await seedListing(owner);
    await pool.query("INSERT INTO leases(id,unit_id,tenant_id,start_date,end_date,monthly_rent,status) VALUES (gen_random_uuid(),$1,$2,'2020-01-01','2020-03-31',100,'active')", [unitId, tenant.id]);
    const { runSweep } = await import('../src/modules/leasing.js');
    const lid = (await pool.query('SELECT id FROM leases')).rows[0].id;
    await pool.query("INSERT INTO rent_schedules(lease_id,due_date,amount) VALUES ($1,'2020-01-01',100)", [lid]);
    expect(await runSweep()).toEqual({ expiredLeases: 1, overdueRent: 1 });
    expect(await runSweep()).toEqual({ expiredLeases: 0, overdueRent: 0 });
  });

  it('monthlyDueDates clamps to month end', () => {
    expect(monthlyDueDates('2027-01-31', '2027-04-30')).toEqual(['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']);
  });
});
