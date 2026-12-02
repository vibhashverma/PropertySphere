# Design decisions

## Job queue: PostgreSQL instead of Redis/BullMQ (for now)
Redis is not installed on the dev machine (and Docker is unavailable), so the queue is a `jobs` table (migration 002).
- Claim with `FOR UPDATE SKIP LOCKED` → many workers, no double processing. `attempts` increments at claim time so a crashing job still burns its budget.
- Retry with exponential backoff; after `max_attempts` the job becomes `dead` (kept, with `last_error`) and an admin can requeue it (`POST /admin/jobs/:id/retry`).
- Crash recovery: jobs `running` past a visibility timeout are requeued (or killed if out of attempts).
- Idempotency: `dedupe_key` is unique (one enqueue per key); notification delivery is also de-duplicated by `notifications.dedupe_key`.
- **Transactional outbox**: API handlers enqueue inside the same DB transaction as the business change, so a job exists iff the change committed.
- Trade-off: polling Postgres is fine at this scale (partial index on queued jobs) but BullMQ/Redis would give lower latency and rate limiting at larger scale. The queue API (`enqueue/claim/succeed/fail`) is small so swapping is contained.

## Worker location
The worker is a separate process (`npm run worker` in apps/property-api) but shares the API's domain code (e.g. `runSweep`) and DB layer, avoiding a duplicated business-logic package. If it grows, extract `apps/workers`.

## Reconciliation never auto-edits money
`payments.reconcile` expires stale pending payments and *flags* ledger mismatches in the audit log; correcting a ledger is a human decision.
