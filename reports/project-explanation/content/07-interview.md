## 16. Interview and live-review preparation

### 16.1 The 30-second explanation
"PropertySphere is a property-rental platform: owners and brokers list units, tenants search, apply and sign, and the system runs the lease — rent schedule, payments, maintenance and analytics. A Next.js UI talks to an Express API that owns all business rules on PostgreSQL; a FastAPI service does analytics and geospatial maths; a worker handles notifications and rent jobs. The key guarantee is that a unit can never have two overlapping active leases — enforced in a locked transaction and by a database exclusion constraint — and an application never becomes a tenancy without approval and a signed contract. Payment, e-signature and email are sandboxes."

### 16.2 The 2-minute explanation
Start with the users (owner, broker, tenant, facility manager, admin) and the journey: **search → inquiry/visit → application → review → lease → sign → activate → rent → maintenance**. The browser only talks to Next.js, which proxies to Express; Express authenticates (JWT, then a database check so deactivation is immediate), authorizes by *relationship* (owner, assigned broker, own lease), validates input, and runs state changes in transactions. Each workflow is an explicit state machine with history. The hardest part is the capstone: activation locks the unit row, re-checks approval, signature, dates and overlap, and a GiST exclusion constraint is the last line of defence; retried requests are idempotent. Money is decimal strings, payments are idempotent and reconciled, webhooks are HMAC-verified and de-duplicated. A PostgreSQL-backed queue with an outbox drives notifications, sweeps and reminders. I tested with 76 API tests (including concurrency), 20 Python tests, UI and Playwright E2E tests, and found and fixed five incident classes. I am clear about what is not done: deployment, running Docker/CI, the demo video, and real integrations.

### 16.3 The 5-minute architecture explanation
1. **Boundaries** (Fig 4.1): UI → Express (only writer) → PostgreSQL; FastAPI stateless; worker shares the DB.
2. **One request** (Fig 4.2): request id → rewrite → `authenticate` → `requireManage` → `BEGIN` → locks → checks → writes → outbox job → `COMMIT` → response; worker later delivers the notification.
3. **Data integrity**: constraints carry invariants (exclusion, partial unique indexes, checks); history tables; money as numeric.
4. **Concurrency**: unit-row lock, installment-row lock, `SKIP LOCKED`, idempotency keys, webhook event table.
5. **Authorization**: role middleware + `propertyAccess`; 404 instead of 403; documents by entity rule; audit.
6. **Failure handling**: analytics timeout/retry/503; queue retry/backoff/dead-letter/admin retry; `/ready` drift detection; reconciliation flags rather than silently fixing.
7. **Quality**: test pyramid and drift guards; incidents as regression tests.
8. **Trade-offs**: SQL over ORM, Postgres queue over Redis, haversine over PostGIS, sandboxes over providers; and the gaps (deployment, Docker/CI unrun, no video).

### 16.4 Technical interview questions and answers
1. **How do you guarantee no overlapping active leases?** In `activate`: lock the unit row, re-check inside the transaction, and rely on the `EXCLUDE USING gist` constraint on `(unit_id, daterange(start,end,'[]'))` for active leases. The constraint holds even if code is bypassed; a test inserts directly with SQL to prove it, and `/ready` checks it exists.
2. **Why both a lock and a constraint?** The lock gives a precise business error and serializes work; the constraint is the safety net for bugs, other writers and restores.
3. **What if two requests activate the same lease?** The second waits on the lock, sees `active`, and returns `200 replay:true`; one schedule exists.
4. **Why does an application not reserve a unit?** Business rule: tenancy needs approval, a signed contract and activation. Lease creation requires `approved`; activation requires `signed`; tests prove each gate.
5. **How is idempotency done for payments?** Required `Idempotency-Key`, unique `(created_by, key)`, replay returns the original, same key with a different body is 409; the installment row is locked so concurrent requests cannot over-commit.
6. **How do you stop a double credit from a duplicate webhook?** `webhook_events` primary key `(provider, event_id)` is inserted first; only the first delivery applies money; credit is also clamped to what is owed.
7. **What happens when the amount in a webhook is wrong?** Result `mismatch`: the payment is marked failed (`amount_mismatch`), nothing is applied, an audit row is written.
8. **How are late provider callbacks handled?** The reconciler marks stale pending payments `failed/expired`; a matching late success is applied and audited as `payment.late_settlement`.
9. **Why 404 instead of 403?** To avoid leaking that a resource exists; the same code is returned for missing and forbidden.
10. **How is authorization structured?** `requireRole` for coarse role, then `propertyAccess`/`requireManage` for the relationship (owner, assigned broker, assigned facility manager) and `tenant_id = user.id` for tenant data; never trusting the UI.
11. **Why check the database on every request if you use JWT?** To make revocation and role changes immediate; the cost is one primary-key lookup. A cache would reintroduce a window.
12. **How do refresh tokens work?** Hashed, rotated on use; reuse of a revoked token revokes all sessions.
13. **Why raw SQL instead of an ORM?** The correctness-critical parts are locks, `ON CONFLICT`, range types and constraints; raw SQL keeps them explicit and reviewable. Trade-off: more boilerplate, no migration generator.
14. **Why a PostgreSQL queue?** Redis was unavailable; it gives transactional enqueue (outbox), `SKIP LOCKED` concurrency and easy inspection. Trade-off: polling and lower throughput than Redis.
15. **What is the transactional outbox here?** The `notify` job row is inserted in the same transaction as the business change, so a job exists iff the change committed.
16. **How do jobs survive a worker crash?** `attempts` increments at claim time; a visibility timeout returns stuck jobs to the queue or kills them if attempts are exhausted.
17. **How do you keep Express and FastAPI from duplicating data?** FastAPI is stateless: Express sends the rows after authorizing and gets numbers back.
18. **What happens if FastAPI is down?** 3 s timeout, two retries with backoff (safe because calls are pure), then a generic 503 with no internals; 4xx is never retried.
19. **How accurate is the geospatial search?** Haversine on a sphere, ≈ 0.3–0.5 % error; documented as an approximation; PostGIS would be the upgrade.
20. **How do you know the OpenAPI document is correct?** A test enumerates live Express routes and compares both ways with the spec, validates real responses against its schemas, requires the committed files to be current, and Newman replays the examples.
21. **What did the incident work teach you?** Rules must live in one place; retries need idempotent contracts; drift must be detected; money needs bounds at creation and settlement; authentication must be revocable; every workflow state needs an exit.
22. **What is not done?** Deployment and its evidence, running Docker and CI on GitHub, a longer narrated demo video, real integrations, a map provider, and several product features (documents UI, refunds, inquiry threads).
23. **How would you scale this?** Add read replicas and caching, move the queue to Redis if needed, split the worker, add an API gateway/rate limiting, and measure with load tests first — none of that has been measured yet.
24. **How would you add a new role or rule safely?** Add the case to the relationship function, add tests for the boundary (other user → 404), regenerate the OpenAPI, and if it touches data add an append-only migration.

### 16.5 Important code walkthrough
| Topic | Where | What to point at |
|---|---|---|
| Activation transaction | `apps/property-api/src/modules/leasing.ts` (`POST /leases/:id/activate`, ≈ line 257) | locks, check order, competitor rejection, audit on failure |
| Overlap constraint | `database/migrations/001_init.sql` (`leases_no_overlap_active`, ≈ line 146) | `EXCLUDE USING gist … WHERE status='active'` |
| Authorization | `src/lib/auth.ts` (`authenticate`, `propertyAccess`, `requireManage`) | DB-backed auth, relationship checks, 404 on no access |
| Payments | `src/modules/operations.ts` (`POST /payments` ≈ line 41, webhook ≈ line 83) | locking, idempotent replay, clamping, late settlement |
| Queue | `src/jobs/queue.ts`, `worker.ts`, `handlers.ts` | `SKIP LOCKED`, backoff, recovery, reconcile |
| Analytics client | `src/lib/analyticsClient.ts` | timeout, retry rules, safe error |
| Drift guard | `src/db/maintenance.ts` | `REQUIRED_INDEXES`, dedupe tool |
| Docs drift test | `test/openapi.test.ts`, `src/docs/routes.ts` | introspection of Express routes |
| Calculations | `apps/property-analytics/app/calc.py` | occupancy merge, arrears aging, haversine, prefilter |
| UI data layer | `apps/web/src/lib/api.ts` | error envelope, refresh-and-retry |

### 16.6 Sample live-change tasks (and how to do them)
| Request | Approach |
|---|---|
| Require a minimum lease length of 3 months | validate in `POST /applications` and `/leases`; add a 400 test; update OpenAPI text and regenerate docs |
| Change the reminder window from 3 to 7 days | `days` default in `rent.reminders` (`handlers.ts`); adjust the reminder test |
| Add a "late fee" field to installments | new migration (append-only), include in the schedule response schema and OpenAPI, test |
| Let brokers (not only owners) assign facility managers | change the `assign` role check, add authorization tests both ways |
| Make the apply form reject income below rent × 2 | server rule in `/applications` first, then a UI message; test the 400 |
| Add `status` filter to `GET /maintenance` | zod query param, SQL condition, OpenAPI param, test |
| Explain/debug "lease won't activate" | check `lease_history`, `audit_logs` action `lease.activation_rejected` with its `code` |

---

## 17. Conclusion
PropertySphere implements the heart of a rental platform with unusual attention to correctness: explicit state machines, database-enforced invariants, idempotent and reconciled money paths, relationship-based authorization, a recoverable job queue, drift-guarded API documentation, and a set of incident investigations that found and fixed real defects. It has been verified with 76 API tests, 20 analytics tests, UI and browser tests and a scripted API journey. Its limits are equally clear and are stated throughout: nothing is deployed, Docker and CI/CD have not been run, the demo video is short and has no voice-over, and every external integration is a sandbox. Closing those gaps — running the pipelines, deploying with HTTPS and a backup drill, recording a longer narrated demonstration, and replacing simulations behind the existing adapter boundaries — is the path from a verified application to a delivered one.
