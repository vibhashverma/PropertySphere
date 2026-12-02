# Workers

Run: `npm run worker` (needs the DB; set `WORKER_PORT` default 4300, `WORKER_POLL_MS`, `JOB_VISIBILITY_SECONDS`, `PAYMENT_PENDING_TTL_MIN`).
Health: `GET :4300/health`, `/ready`, `/metrics` (processed/succeeded/retried/dead counters + queue depth by status).

| Job | Trigger | What it does | Idempotency |
|---|---|---|---|
| `notify` | API (outbox): application decision, lease activated, payment received, maintenance status | In-app notification + **sandbox** email (recorded, never sent) | `notifications.dedupe_key` |
| `lease.sweep` | hourly | expire ended leases, mark overdue rent | state-based, re-runnable |
| `rent.reminders` | daily | reminder for unpaid rent due within 3 days | one per installment |
| `payments.reconcile` | hourly | expire stale pending payments; flag ledger mismatches | audit de-dupe |

Scheduling uses period dedupe keys (`lease.sweep:2027-05-01T10`), so several workers/restarts enqueue each period once.
Failed jobs: admin UI **Background jobs** (`/dashboard/jobs`) or `GET /api/v1/admin/jobs?status=dead`; recover with Retry.
Email provider outage is simulated with recipients at `@fail.test`.

Windows note: graceful shutdown handles SIGINT/SIGTERM, but Windows terminates Node abruptly on kill, so shutdown was **not** exercised here; crash recovery (visibility timeout) is what covers abrupt stops and is tested.
