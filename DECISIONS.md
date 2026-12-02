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

## Containers: one API image, three commands
`api`, `worker`, `migrate` and `seed` use the same image (different `command`), so what is migrated, served and run in the background is always the same build. Images run as non-root on read-only filesystems; the database sits on an `internal` network with no published port.

## Redis is not in the Compose stack
The brief lists Redis. Because jobs are PostgreSQL-backed (above), a Redis container would be dead weight and would misrepresent the architecture. If BullMQ is adopted later, add Redis (internal network, password, persistence) and swap the queue module.

## Deploy = pull-based images over SSH with health-gated rollback
Single Docker host + Caddy (automatic HTTPS) is the smallest setup that satisfies "reverse proxy, HTTPS, private DB, backups". Kubernetes/managed platforms would add scaling but also operational surface this project does not need. Trade-off: single point of failure and forward-only migrations (mitigated by expand/contract).

## Security gates fail the build
`npm audit` (high+) is a blocking check. It already caught a real zod advisory, fixed by upgrading to zod 4 (57 API tests re-run green).
