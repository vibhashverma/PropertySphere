## 8. Security and authorization

### 8.1 Authentication
- Passwords hashed with bcrypt; login runs a dummy comparison for unknown emails (no user-enumeration timing signal); public registration can only create tenant / owner / broker accounts.
- **JWT access token (15 min)** + **opaque refresh token (14 days)**. Refresh tokens are stored hashed, **rotated on every use**, and reuse of a revoked token revokes all of that user's sessions (`token_reuse`). Logout revokes the presented token.
- **Immediate revocation:** `authenticate` verifies the JWT and then loads the account from the database on every request. A deactivated account gets `401 account_disabled` at once and a changed role takes effect at once (INC-004). Cost: one primary-key lookup per request.

### 8.2 Role-based access control and permission matrix
Roles are a fixed column on `users` (there is no roles/permissions table; the matrix is code). Enforcement happens in two steps: `requireRole(...)` for coarse role, then a **resource-level relationship check**.

| Resource / action | Owner | Broker | Tenant | Facility mgr | Admin |
|---|---|---|---|---|---|
| Create property | own | – | – | – | any (with ownerId) |
| View/manage property, units, listings | owned | assigned | – | view assigned (no manage) | all |
| Applications on a property | owned | assigned | own only | **never** | all |
| Leases, rent, payments, deposits | owned | assigned | own only | **never** | all |
| Maintenance requests | owned | assigned | own only | assigned property | all |
| Documents | by entity rule (6.11) | by entity rule | own entities | maintenance only | all |
| Analytics | owned | assigned | – | **never** | all |
| Users / audit / jobs | – | – | – | – | yes |

### 8.3 Ownership and lease-relationship checks
Every sensitive route resolves the relationship from the database, never from the request: property access through `propertyAccess`, unit-level management through `requireManage(db, user, unitId)`, tenant data through `lease.tenant_id = user.id`. **No access → 404** (the same response as "does not exist").

### 8.4 Tenant permissions
A tenant can read only their own applications, leases, rent schedule, deposit, payments, maintenance and the documents attached to those; can submit maintenance only with an active lease; can pay only on their own active lease; can withdraw but not approve their own application; and cannot manage leases. Tested: tenant A cannot read tenant B's lease, rent schedule, payments or deposit, or withdraw B's application.

### 8.5 Secure document access
Documents are never reachable by URL; they pass through the authorized route, are served as `attachment` with `nosniff`, have server-generated storage keys (no path traversal) and every download and denial is audited. Tests cover stranger, unrelated owner, facility manager (denied for application documents) and the owner/tenant (allowed). INC-004 records what was probed.

### 8.6 Webhook and input security
Webhooks require `x-signature` = HMAC-SHA256 of the **raw body** with `WEBHOOK_SECRET` (constant-time comparison); events are de-duplicated; amounts are reconciled. All input is validated server-side (zod / Pydantic); errors use one safe envelope with a request id and never include stack traces; helmet sets standard headers; SQL is parameterised.

### 8.7 Audit history
`audit_logs` records who did what with the request id: `property.create`, `unit.create`, `application.*`, `lease.create|activate|activation_rejected|renew|terminate`, `document.upload|download|denied`, `payment.mismatch|overpayment|late_settlement|expired|reconcile_mismatch`, `user.create|deactivate|reactivate`, `job.retry`. State-machine tables add per-entity history. Admins can read the log in the UI.

### 8.8 Security summary and honest gaps
Verified by tests: cross-user and cross-role access (owner vs owner, broker outside assignment, tenant vs tenant, facility manager scope, documents), token rotation/reuse, webhook signature, idempotency, injection probe, safe errors, log hygiene.
**Gaps:** no rate limiting or login lockout; tokens are kept in `localStorage` in the browser (XSS-exposed; httpOnly cookies are stronger); no CSRF concern today because auth is a bearer header; no MFA; no virus scanning of uploads; CSP is only helmet's default; Swagger UI is served without helmet (disable with `DOCS_ENABLED=false`); no penetration test was performed; HTTPS exists only as configuration (Caddy), not as a verified deployment.

---

## 9. Services in depth

### 9.1 Express API
Modules in `apps/property-api/src/modules`: `auth`, `properties` (properties, units, listings, search), `leasing` (inquiries, visits, applications, leases, webhooks), `operations` (rent, payments, maintenance, documents), `analytics`, `jobs` (notifications, admin queue), `sandbox` (dev-only provider stand-ins, `SANDBOX_ENABLED`). Conventions: `/api/v1` prefix, consistent error envelope `{error:{code,message,details?,requestId}}`, pagination (`page`, `pageSize ≤ 100`), request ids, structured JSON logs, health/readiness, graceful shutdown on SIGTERM/SIGINT. **65 operations** over 58 paths are described by an OpenAPI 3.1 document served at `/openapi.json` and rendered at `/docs`.

### 9.2 FastAPI services
`apps/property-analytics` is stateless and bounded: five analytics endpoints, three geospatial endpoints, `/health`, `/ready`. Pydantic bounds every input (coordinates, positive radius ≤ 500 km, money ≥ 0 with two decimals, ≤ 50,000 items, ordered dates); validation errors are a uniform 422; unexpected errors are a generic 500 with details only in logs; money is returned as exact strings.

### 9.3 Frontend
Next.js App Router, one client-side data layer (`lib/api.ts`: typed fetch wrapper, error envelope → `ApiError`, single refresh-and-retry on 401). Screens: public search and listing detail; sign-in/registration; dashboard shell with role-based navigation (a UX convenience — the API enforces access); properties & units, listings, inquiries, visits, applications, leases (with history), my lease & rent (sandbox signing and payments), maintenance, analytics, notifications, users, audit log, background jobs. Forms validate with zod and show errors visibly; mutations use confirmation dialogs for destructive actions; toasts report outcomes; every list has loading, empty and error states; apply uses an idempotency key.

### 9.4 PostgreSQL
Accessed through `pg` with parameterised SQL; DATE and NUMERIC parsed as strings; a `tx()` helper wraps `BEGIN/COMMIT/ROLLBACK`; locks and constraints as in Chapter 5.

### 9.5 Redis
**Not used.** Redis is part of the brief's stack but was not installed, and the queue design below does not need it. If adopted later it would hold caching and a BullMQ queue; the queue module is small enough to swap (DECISIONS.md).

### 9.6 Workers
![Figure 9.1 — Job lifecycle](diagrams/fsm_job.svg)

A separate process (`npm run worker`) claims jobs with `FOR UPDATE SKIP LOCKED`, runs handlers, retries with exponential backoff, and marks jobs `dead` after `max_attempts` (kept with `last_error`). Jobs: `notify` (in-app + sandbox email), `lease.sweep` (hourly), `rent.reminders` (daily), `payments.reconcile` (hourly). Properties that make it safe: idempotent enqueue (`dedupe_key`), **transactional outbox** (the job exists iff the business change committed), stale-lock recovery after a visibility timeout, idempotent handlers, an admin page to inspect and retry dead jobs, and `/health`, `/ready`, `/metrics` on the worker. Graceful-shutdown code exists but could not be demonstrated on Windows.

### 9.7 Integrations
| Integration | Status | What is real |
|---|---|---|
| Payments | **Sandbox / simulated** | idempotent creation, HMAC webhook verification, duplicate-event handling, amount reconciliation, late settlement, overpayment handling |
| E-signature | **Sandbox / simulated** (not legally binding) | request/attempt model, HMAC webhooks, ordering guard, re-send recovery |
| Email / SMS | **Sandbox** (email recorded, never sent; SMS not implemented) | queue, retry/backoff, dedupe, failure simulation (`@fail.test`) |
| Object storage | **Local-disk adapter** | authorization, audit; not an S3-compatible store |
| Maps | **Not integrated** | coordinates + SVG plot only |
| Analytics service | **Real internal service** | timeout, bounded retry, safe 503 |

### 9.8 Real versus mocked — summary
Real: all business logic, authorization, database constraints, queue, analytics service. Simulated or absent: every external provider (payments, e-signature, email), real object storage, map tiles. Nothing in the system should be described as a production integration.
