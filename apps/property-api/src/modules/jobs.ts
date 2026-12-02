import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { HttpError, notFound, parse, uuid, wrap } from '../lib/http.js';
import { audit, authenticate, me, requireRole } from '../lib/auth.js';
import { retryDead } from '../jobs/queue.js';

const r = Router();

// ---- user notifications (created by the worker) ----
r.get('/notifications', authenticate, wrap(async (req, res) => {
  const { rows } = await pool.query('SELECT id,kind,title,body,read_at,created_at FROM notifications WHERE user_id=$1 ORDER BY created_at DESC LIMIT 50', [me(req).id]);
  res.json({ data: rows, unread: rows.filter((n) => !n.read_at).length });
}));
r.post('/notifications/:id/read', authenticate, wrap(async (req, res) => {
  const id = parse(uuid, req.params.id);
  const x = await pool.query('UPDATE notifications SET read_at=COALESCE(read_at,now()) WHERE id=$1 AND user_id=$2 RETURNING id', [id, me(req).id]);
  if (!x.rowCount) throw notFound('Notification');
  res.status(204).end();
}));

// ---- admin: queue visibility + controlled recovery ----
r.get('/admin/jobs', authenticate, requireRole('admin'), wrap(async (req, res) => {
  const { status } = parse(z.object({ status: z.enum(['queued', 'running', 'succeeded', 'dead']).optional() }), req.query);
  const { rows } = await pool.query(
    `SELECT id,type,status,attempts,max_attempts,run_at,last_error,created_at,finished_at FROM jobs ${status ? 'WHERE status=$1' : ''} ORDER BY id DESC LIMIT 100`, status ? [status] : []);
  const counts = (await pool.query('SELECT status, count(*)::int c FROM jobs GROUP BY status')).rows;
  res.json({ counts: Object.fromEntries(counts.map((c) => [c.status, c.c])), jobs: rows });
}));
r.post('/admin/jobs/:id/retry', authenticate, requireRole('admin'), wrap(async (req, res) => {
  const id = z.coerce.number().int().positive().parse(req.params.id);
  if (!(await retryDead(id))) throw new HttpError(409, 'not_dead', 'Only dead jobs can be retried');
  await audit(pool, req, 'job.retry', 'job', String(id));
  res.json({ requeued: id });
}));
export default r;
