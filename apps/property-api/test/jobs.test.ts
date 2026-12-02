import { beforeEach, describe, expect, it } from 'vitest';
import { API, api, auth, makeUser, readyLease, resetDb, seedListing } from './helpers.js';
import { pool } from '../src/db/pool.js';
import { claim, enqueue, recoverStale, retryDead } from '../src/jobs/queue.js';
import { drain, runJob, schedule } from '../src/jobs/worker.js';
import { handlers } from '../src/jobs/handlers.js';

beforeEach(resetDb);
const count = async (sql: string, p: unknown[] = []) => (await pool.query(sql, p)).rows[0].c as number;

describe('queue semantics', () => {
  it('enqueue is idempotent by dedupeKey', async () => {
    const a = await enqueue(pool, 'lease.sweep', {}, { dedupeKey: 'k1' });
    const b = await enqueue(pool, 'lease.sweep', {}, { dedupeKey: 'k1' });
    expect(a).toBeTruthy(); expect(b).toBeUndefined();
    expect(await count('SELECT count(*)::int c FROM jobs')).toBe(1);
  });
  it('concurrent workers never claim the same job twice', async () => {
    for (let i = 0; i < 30; i++) await enqueue(pool, 'noop', { i });
    const claimed: number[] = [];
    await Promise.all([1, 2, 3, 4, 5].map(async (w) => { for (;;) { const j = await claim(`w${w}`); if (!j) break; claimed.push(j.id); } }));
    expect(claimed).toHaveLength(30); expect(new Set(claimed).size).toBe(30);
  });
  it('future jobs (run_at) are not claimed early', async () => {
    await enqueue(pool, 'noop', {}, { runAt: new Date(Date.now() + 60_000) });
    expect(await claim('w')).toBeNull();
  });
  it('unknown job types go straight to dead (no pointless retries)', async () => {
    await enqueue(pool, 'does.not.exist', {});
    await drain();
    const j = (await pool.query('SELECT status,attempts,last_error FROM jobs')).rows[0];
    expect(j.status).toBe('dead'); expect(j.last_error).toMatch(/no handler/);
  });
  it('stale running jobs from a crashed worker are recovered; exhausted ones die', async () => {
    await enqueue(pool, 'noop', {}); await enqueue(pool, 'noop', {}, { maxAttempts: 1 });
    await claim('crashy'); await claim('crashy'); // both now running, attempts=1
    await pool.query("UPDATE jobs SET locked_at = now() - interval '1 hour'");
    expect(await recoverStale(300)).toBe(2);
    const st = (await pool.query('SELECT max_attempts, status FROM jobs ORDER BY id')).rows;
    expect(st[0].status).toBe('queued'); expect(st[1].status).toBe('dead');
    expect(await recoverStale(300)).toBe(0); // fresh running job untouched
  });
  it('failure backs off exponentially before the next attempt', async () => {
    await enqueue(pool, 'notify', { userId: '00000000-0000-0000-0000-000000000000', kind: 'x', title: 't', dedupeKey: 'd' }); // FK violation -> fails
    const j = (await claim('w'))!;
    expect(await runJob(j, 2000)).toBe('retry');
    const r = (await pool.query("SELECT status, extract(epoch from run_at - now()) AS wait, last_error FROM jobs")).rows[0];
    expect(r.status).toBe('queued'); expect(Number(r.wait)).toBeGreaterThan(0.5); expect(r.last_error).toBeTruthy();
  });
});

describe('notifications via transactional outbox', () => {
  it('approval enqueues a notification that the worker delivers once; user can read it', async () => {
    const o = await makeUser('owner'), t = await makeUser('tenant'); const s = await seedListing(o);
    const a = (await api().post(`${API}/applications`).set(auth(t)).send({ unitId: s.unitId, desiredStart: '2027-01-01', desiredEnd: '2027-06-30', monthlyIncome: 1 })).body;
    expect(await count('SELECT count(*)::int c FROM jobs')).toBe(0); // tenant's own submit does not notify
    await api().post(`${API}/applications/${a.id}/transition`).set(auth(o)).send({ to: 'under_review' });
    await api().post(`${API}/applications/${a.id}/transition`).set(auth(o)).send({ to: 'approved' });
    expect(await count("SELECT count(*)::int c FROM jobs WHERE status='queued'")).toBe(2);
    await drain();
    const list = (await api().get(`${API}/notifications`).set(auth(t))).body;
    expect(list.data.map((n: any) => n.kind).sort()).toEqual(['application.approved', 'application.under_review']);
    expect(list.unread).toBe(2);
    expect((await pool.query('SELECT DISTINCT email_status FROM notifications')).rows).toEqual([{ email_status: 'sandbox_sent' }]);
    expect((await api().get(`${API}/notifications`).set(auth(o))).body.data).toHaveLength(0); // not visible to others
    expect((await api().post(`${API}/notifications/${list.data[0].id}/read`).set(auth(o))).status).toBe(404);
    expect((await api().post(`${API}/notifications/${list.data[0].id}/read`).set(auth(t))).status).toBe(204);
    expect((await api().get(`${API}/notifications`).set(auth(t))).body.unread).toBe(1);
  });
  it('a rolled-back change leaves no job behind', async () => {
    const o = await makeUser('owner'), t = await makeUser('tenant'); const s = await seedListing(o);
    const a = (await api().post(`${API}/applications`).set(auth(t)).send({ unitId: s.unitId, desiredStart: '2027-01-01', desiredEnd: '2027-06-30', monthlyIncome: 1 })).body;
    const bad = await api().post(`${API}/applications/${a.id}/transition`).set(auth(o)).send({ to: 'approved' }); // submitted -> approved is illegal
    expect(bad.status).toBe(409); expect(await count('SELECT count(*)::int c FROM jobs')).toBe(0);
  });
  it('re-running the notify handler (redelivery) never duplicates', async () => {
    const t = await makeUser('tenant'); const p = { userId: t.id, kind: 'k', title: 'T', dedupeKey: 'same' };
    await handlers.notify(p, {} as any); await handlers.notify(p, {} as any); await handlers.notify(p, {} as any);
    expect(await count('SELECT count(*)::int c FROM notifications')).toBe(1);
  });
  it('provider outage: retried with backoff, dies after max attempts, in-app copy kept once, admin can recover', async () => {
    const t = await makeUser('tenant'); const admin = await makeUser('admin');
    await pool.query('UPDATE users SET email=$2 WHERE id=$1', [t.id, 'down@fail.test']);
    await enqueue(pool, 'notify', { userId: t.id, kind: 'k', title: 'Hello', dedupeKey: 'out-1' }, { maxAttempts: 3 });
    await drain();
    const j = (await pool.query('SELECT id,status,attempts,last_error FROM jobs')).rows[0];
    expect(j.status).toBe('dead'); expect(j.attempts).toBe(3); expect(j.last_error).toMatch(/provider unavailable/);
    expect((await pool.query('SELECT email_status FROM notifications')).rows).toEqual([{ email_status: 'failed' }]);
    // admin sees the failure and non-admins cannot
    const dead = await api().get(`${API}/admin/jobs?status=dead`).set(auth(admin));
    expect(dead.body.counts.dead).toBe(1); expect(dead.body.jobs[0].last_error).toMatch(/provider/);
    expect((await api().get(`${API}/admin/jobs`).set(auth(t))).status).toBe(403);
    expect((await api().post(`${API}/admin/jobs/${j.id}/retry`).set(auth(t))).status).toBe(403);
    // provider recovers -> controlled retry succeeds without duplicating the notification
    await pool.query('UPDATE users SET email=$2 WHERE id=$1', [t.id, 'back@ok.test']);
    expect((await api().post(`${API}/admin/jobs/${j.id}/retry`).set(auth(admin))).body.requeued).toBe(Number(j.id));
    expect((await api().post(`${API}/admin/jobs/${j.id}/retry`).set(auth(admin))).status).toBe(409); // not dead any more
    await drain();
    expect((await pool.query('SELECT status FROM jobs')).rows[0].status).toBe('succeeded');
    expect((await pool.query('SELECT email_status FROM notifications')).rows).toEqual([{ email_status: 'sandbox_sent' }]);
    expect(await retryDead(j.id)).toBe(false);
  });
});

describe('scheduled work', () => {
  async function activeLease() {
    const o = await makeUser('owner'), t = await makeUser('tenant'); const s = await seedListing(o);
    const { leaseId } = await readyLease(o, t, s.unitId, '2027-01-01', '2027-06-30');
    await api().post(`${API}/leases/${leaseId}/activate`).set(auth(o));
    await pool.query('DELETE FROM jobs');
    await pool.query('DELETE FROM rent_schedules');
    return { o, t, leaseId };
  }
  it('rent reminders: one per installment due soon, even if the job runs repeatedly', async () => {
    const { t, leaseId } = await activeLease();
    await pool.query("INSERT INTO rent_schedules(lease_id,due_date,amount) VALUES ($1, current_date + 2, 1500), ($1, current_date + 40, 1500), ($1, current_date - 5, 1500)", [leaseId]);
    for (let i = 0; i < 3; i++) { await enqueue(pool, 'rent.reminders', {}); await drain(); }
    const n = (await pool.query("SELECT user_id, kind FROM notifications")).rows;
    expect(n).toEqual([{ user_id: t.id, kind: 'rent.reminder' }]);
  });
  it('scheduler is idempotent per period; sweep job expires leases and flags overdue rent', async () => {
    const { leaseId } = await activeLease();
    await pool.query("UPDATE leases SET start_date='2020-01-01', end_date='2020-03-31' WHERE id=$1", [leaseId]);
    await pool.query("INSERT INTO rent_schedules(lease_id,due_date,amount) VALUES ($1,'2020-01-01',100)", [leaseId]);
    const now = new Date('2027-05-01T10:15:00Z');
    await schedule(now); await schedule(now); await schedule(new Date('2027-05-01T10:45:00Z'));
    expect(await count('SELECT count(*)::int c FROM jobs')).toBe(3); // sweep, reconcile (hourly), reminders (daily)
    await drain();
    expect((await pool.query('SELECT status FROM leases WHERE id=$1', [leaseId])).rows[0].status).toBe('expired');
    expect((await pool.query('SELECT status FROM rent_schedules')).rows[0].status).toBe('overdue');
    expect(await count("SELECT count(*)::int c FROM jobs WHERE status='succeeded'")).toBe(3);
  });
  it('payment reconciliation expires stale pending payments and flags (once) a ledger mismatch without changing money', async () => {
    const { t, leaseId } = await activeLease();
    const sid = (await pool.query("INSERT INTO rent_schedules(lease_id,due_date,amount,paid_amount,status) VALUES ($1,'2027-02-01',1500,1500,'paid') RETURNING id", [leaseId])).rows[0].id;
    await pool.query("INSERT INTO payments(lease_id,schedule_id,kind,amount,status,idempotency_key,created_by,created_at) VALUES ($1,$2,'rent',700,'pending','old',$3, now() - interval '3 days')", [leaseId, sid, t.id]);
    for (let i = 0; i < 2; i++) { await enqueue(pool, 'payments.reconcile', {}); await drain(); }
    expect((await pool.query('SELECT status FROM payments')).rows[0].status).toBe('failed');
    expect(await count("SELECT count(*)::int c FROM audit_logs WHERE action='payment.expired'")).toBe(1);
    expect(await count("SELECT count(*)::int c FROM audit_logs WHERE action='payment.reconcile_mismatch'")).toBe(1); // paid 1500 but 0 settled
    expect((await pool.query('SELECT paid_amount FROM rent_schedules WHERE id=$1', [sid])).rows[0].paid_amount).toBe('1500.00'); // detected, never auto-edited
  });
});
