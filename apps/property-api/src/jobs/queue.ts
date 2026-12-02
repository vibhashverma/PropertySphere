import { pool, type Q } from '../db/pool.js';

export interface Job { id: number; type: string; payload: any; attempts: number; max_attempts: number }

/** Idempotent enqueue. With a dedupeKey, a second call is a no-op. Pass a transaction client to get an outbox guarantee. */
export async function enqueue(db: Q, type: string, payload: object = {}, opts: { dedupeKey?: string; runAt?: Date; maxAttempts?: number } = {}) {
  const r = await db.query(
    `INSERT INTO jobs(type,payload,dedupe_key,run_at,max_attempts) VALUES ($1,$2,$3,COALESCE($4,now()),COALESCE($5,5))
     ON CONFLICT (dedupe_key) DO NOTHING RETURNING id`,
    [type, JSON.stringify(payload), opts.dedupeKey ?? null, opts.runAt ?? null, opts.maxAttempts ?? null]);
  return r.rows[0]?.id as number | undefined;
}

/**
 * Claim one due job. FOR UPDATE SKIP LOCKED lets many workers run concurrently without double-processing.
 * attempts is incremented at claim time, so a worker crash still counts as an attempt (no infinite crash loops).
 */
export async function claim(workerId: string): Promise<Job | null> {
  const r = await pool.query(
    `UPDATE jobs SET status='running', locked_at=now(), locked_by=$1, attempts=attempts+1
     WHERE id = (SELECT id FROM jobs WHERE status='queued' AND run_at <= now() ORDER BY run_at, id FOR UPDATE SKIP LOCKED LIMIT 1)
     RETURNING id,type,payload,attempts,max_attempts`, [workerId]);
  return r.rows[0] ?? null;
}

export const succeed = (id: number) =>
  pool.query("UPDATE jobs SET status='succeeded', finished_at=now(), locked_at=NULL, locked_by=NULL, last_error=NULL WHERE id=$1 AND status='running'", [id]);

/** Failure: exponential backoff (2^attempt * base) until max_attempts, then 'dead' (kept for inspection + manual retry). */
export async function fail(job: Job, err: unknown, backoffBaseMs = 2000) {
  const msg = String((err as Error)?.message ?? err).slice(0, 1000);
  if (job.attempts >= job.max_attempts) {
    await pool.query("UPDATE jobs SET status='dead', finished_at=now(), locked_at=NULL, locked_by=NULL, last_error=$2 WHERE id=$1", [job.id, msg]);
    return 'dead' as const;
  }
  const delay = backoffBaseMs * 2 ** (job.attempts - 1);
  await pool.query("UPDATE jobs SET status='queued', run_at=now()+ make_interval(secs => $3), locked_at=NULL, locked_by=NULL, last_error=$2 WHERE id=$1", [job.id, msg, delay / 1000]);
  return 'retry' as const;
}

/** Crash recovery: jobs 'running' longer than the visibility timeout belong to a dead worker; put them back. */
export async function recoverStale(visibilitySeconds = 300) {
  const r = await pool.query(
    `UPDATE jobs SET status = CASE WHEN attempts >= max_attempts THEN 'dead' ELSE 'queued' END,
        locked_at=NULL, locked_by=NULL, last_error=COALESCE(last_error,'worker lost (visibility timeout)')
     WHERE status='running' AND locked_at < now() - make_interval(secs => $1) RETURNING id`, [visibilitySeconds]);
  return r.rowCount ?? 0;
}

/** Controlled recovery path for dead jobs (admin). Resets attempts so the job gets a fresh retry budget. */
export async function retryDead(id: number) {
  const r = await pool.query("UPDATE jobs SET status='queued', attempts=0, run_at=now(), finished_at=NULL WHERE id=$1 AND status='dead' RETURNING id", [id]);
  return (r.rowCount ?? 0) > 0;
}
