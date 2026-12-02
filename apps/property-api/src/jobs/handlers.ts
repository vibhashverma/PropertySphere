import { pool } from '../db/pool.js';
import { runSweep } from '../modules/leasing.js';
import { audit } from '../lib/auth.js';
import { enqueue, type Job } from './queue.js';

/** Email adapter. SANDBOX ONLY: records delivery, never sends real email. Addresses at @fail.test simulate a provider outage. */
export async function sandboxEmail(to: string, _subject: string, _body: string) {
  if (to.endsWith('@fail.test')) throw new Error('email provider unavailable (simulated)');
  return { provider: 'sandbox', accepted: true };
}

type Handler = (payload: any, job: Job) => Promise<unknown>;

export const handlers: Record<string, Handler> = {
  // Idempotent: ON CONFLICT(dedupe_key) means redelivery / retry after partial failure never duplicates a notification.
  async notify(p: { userId: string; kind: string; title: string; body?: string; dedupeKey: string }) {
    const ins = await pool.query(
      `INSERT INTO notifications(user_id,kind,title,body,dedupe_key) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (dedupe_key) DO NOTHING RETURNING id`,
      [p.userId, p.kind, p.title, p.body ?? '', p.dedupeKey]);
    const row = ins.rows[0] ?? (await pool.query('SELECT id,email_status FROM notifications WHERE dedupe_key=$1', [p.dedupeKey])).rows[0];
    if (row.email_status === 'sandbox_sent') return { duplicate: true };
    const u = (await pool.query('SELECT email FROM users WHERE id=$1', [p.userId])).rows[0];
    if (!u) return { skipped: 'user gone' };
    try {
      await sandboxEmail(u.email, p.title, p.body ?? '');
    } catch (e) {
      await pool.query("UPDATE notifications SET email_status='failed' WHERE id=$1", [row.id]);
      throw e; // let the queue retry with backoff; the in-app notification already exists and is not duplicated
    }
    await pool.query("UPDATE notifications SET email_status='sandbox_sent' WHERE id=$1", [row.id]);
    return { delivered: true };
  },

  async 'lease.sweep'() { return runSweep(); },

  /** Reminders for rent due within `days` (default 3) that is still unpaid. One reminder per installment (dedupe). */
  async 'rent.reminders'(p: { days?: number } = {}) {
    const days = p.days ?? 3;
    const { rows } = await pool.query(
      `SELECT rs.id, rs.due_date, rs.amount, rs.paid_amount, l.tenant_id FROM rent_schedules rs JOIN leases l ON l.id=rs.lease_id
       WHERE l.status='active' AND rs.status IN ('due','partial') AND rs.due_date >= current_date AND rs.due_date <= current_date + $1::int`, [days]);
    let queued = 0;
    for (const r of rows) {
      const id = await enqueue(pool, 'notify', {
        userId: r.tenant_id, kind: 'rent.reminder', title: 'Rent due soon',
        body: `Rent of ${(Number(r.amount) - Number(r.paid_amount)).toFixed(2)} is due on ${r.due_date}.`, dedupeKey: `rent-reminder:${r.id}`,
      }, { dedupeKey: `job:rent-reminder:${r.id}` });
      if (id) queued++;
    }
    return { candidates: rows.length, queued };
  },

  /**
   * Reconciliation:
   *  1. expire payments stuck 'pending' longer than the TTL (provider never called back);
   *  2. DETECT (never auto-fix) rent installments whose paid_amount != sum of succeeded payments — flagged in audit for a human.
   */
  async 'payments.reconcile'() {
    const ttl = Number(process.env.PAYMENT_PENDING_TTL_MIN ?? 1440);
    const exp = await pool.query("UPDATE payments SET status='failed', failure_reason='expired' WHERE status='pending' AND created_at < now() - make_interval(mins => $1) RETURNING id", [ttl]);
    for (const x of exp.rows) await audit(pool, null, 'payment.expired', 'payment', x.id, { ttlMinutes: ttl });
    const mism = await pool.query(
      `SELECT rs.id, rs.paid_amount, COALESCE(sum(p.applied_amount),0) AS settled FROM rent_schedules rs
       LEFT JOIN payments p ON p.schedule_id=rs.id AND p.status='succeeded'
       GROUP BY rs.id HAVING rs.paid_amount <> COALESCE(sum(p.applied_amount),0)`);
    for (const m of mism.rows) {
      const flagged = await pool.query("SELECT 1 FROM audit_logs WHERE action='payment.reconcile_mismatch' AND entity_id=$1 AND detail->>'paid'=$2 AND detail->>'settled'=$3", [m.id, m.paid_amount, m.settled]);
      if (!flagged.rowCount) await audit(pool, null, 'payment.reconcile_mismatch', 'rent_schedule', m.id, { paid: m.paid_amount, settled: m.settled });
    }
    return { expired: exp.rowCount, mismatches: mism.rowCount };
  },
};
