import http from 'node:http';
import os from 'node:os';
import { pool } from '../db/pool.js';
import { log } from '../lib/http.js';
import { handlers } from './handlers.js';
import { claim, enqueue, fail, recoverStale, succeed, type Job } from './queue.js';

export const metrics = { processed: 0, succeeded: 0, retried: 0, dead: 0, unknownType: 0, startedAt: new Date().toISOString() };

/** Run one claimed job through its handler. Exported for tests. Returns the outcome. */
export async function runJob(job: Job, backoffBaseMs = 2000): Promise<'ok' | 'retry' | 'dead'> {
  metrics.processed++;
  const h = handlers[job.type];
  try {
    if (!h) { metrics.unknownType++; throw Object.assign(new Error(`no handler for ${job.type}`), { permanent: true }); }
    const out = await h(job.payload, job);
    await succeed(job.id);
    metrics.succeeded++;
    log('info', 'job ok', { jobId: job.id, type: job.type, attempt: job.attempts, out });
    return 'ok';
  } catch (e) {
    if ((e as any).permanent) job.attempts = job.max_attempts; // no point retrying an unknown job type
    const r = await fail(job, e, backoffBaseMs);
    if (r === 'dead') metrics.dead++; else metrics.retried++;
    log('warn', 'job failed', { jobId: job.id, type: job.type, attempt: job.attempts, outcome: r, err: String((e as Error).message) });
    return r;
  }
}

/** Process due jobs until none remain (tests / manual drain). */
export async function drain(workerId = 'drain', max = 1000) {
  let n = 0;
  for (; n < max; n++) { const j = await claim(workerId); if (!j) break; await runJob(j, 0); }
  return n;
}

/** Recurring work. dedupe keys make this safe with many workers or restarts: each period enqueues once. */
export async function schedule(now = new Date()) {
  const hour = now.toISOString().slice(0, 13), day = now.toISOString().slice(0, 10);
  await enqueue(pool, 'lease.sweep', {}, { dedupeKey: `lease.sweep:${hour}` });
  await enqueue(pool, 'payments.reconcile', {}, { dedupeKey: `payments.reconcile:${hour}` });
  await enqueue(pool, 'rent.reminders', {}, { dedupeKey: `rent.reminders:${day}` });
}

export async function startWorker() {
  const id = `${os.hostname()}:${process.pid}`;
  let stopping = false;
  let current: Promise<unknown> = Promise.resolve();
  const pollMs = Number(process.env.WORKER_POLL_MS ?? 1000);

  const health = http.createServer(async (req, res) => {
    if (req.url === '/health') { res.end(JSON.stringify({ status: stopping ? 'stopping' : 'ok' })); return; }
    if (req.url === '/ready') {
      try { await pool.query('SELECT 1'); res.end(JSON.stringify({ status: 'ready' })); } catch { res.statusCode = 503; res.end(JSON.stringify({ status: 'db_unavailable' })); }
      return;
    }
    if (req.url === '/metrics') {
      const q = (await pool.query("SELECT status, count(*)::int c FROM jobs GROUP BY status")).rows;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ worker: id, ...metrics, queue: Object.fromEntries(q.map((r) => [r.status, r.c])) }));
      return;
    }
    res.statusCode = 404; res.end();
  }).listen(Number(process.env.WORKER_PORT ?? 4300));

  const tick = async () => {
    let lastSchedule = 0, lastRecover = 0;
    while (!stopping) {
      try {
        const now = Date.now();
        if (now - lastSchedule > 60_000) { await schedule(); lastSchedule = now; }
        if (now - lastRecover > 60_000) { const n = await recoverStale(Number(process.env.JOB_VISIBILITY_SECONDS ?? 300)); if (n) log('warn', 'recovered stale jobs', { n }); lastRecover = now; }
        const job = await claim(id);
        if (!job) { await new Promise((r) => setTimeout(r, pollMs)); continue; }
        current = runJob(job);
        await current;
      } catch (e) {
        log('error', 'worker loop error', { err: String((e as Error).message) });
        await new Promise((r) => setTimeout(r, pollMs * 2));
      }
    }
  };
  const loop = tick();

  // Graceful shutdown: stop claiming, let the in-flight job finish, close resources.
  const stop = async (sig: string) => {
    if (stopping) return;
    stopping = true; log('info', 'worker shutting down', { sig });
    const t = setTimeout(() => process.exit(1), 15_000); t.unref();
    await current.catch(() => {}); await loop.catch(() => {});
    health.close(); await pool.end(); process.exit(0);
  };
  process.on('SIGINT', () => void stop('SIGINT')); process.on('SIGTERM', () => void stop('SIGTERM'));
  log('info', 'worker started', { id });
}

if (/worker\.(ts|js)$/.test(process.argv[1] ?? '')) startWorker();
